#!/usr/bin/env node
/**
 * Express Logistics — PostgreSQL Backup Script (pg_dump -Fc + SHA-256 checksum)
 *
 * Usage:
 *   node scripts/backup.mjs
 *   node scripts/backup.mjs --help
 *
 * Environment variables (falls back to server/.env when unset):
 *   DATABASE_URL   PostgreSQL connection string
 *   BACKUP_DIR     Output directory (default: ./backups)
 *   PG_CONTAINER   Docker container name used when local pg_dump is missing
 *                  (default: express-logistics-db)
 *
 * Schedule nightly on Windows with Task Scheduler (example: 02:00 AM daily):
 *   schtasks /Create /SC DAILY /TN "DeliveryProject_NightlyBackup" /ST 02:00 ^
 *     /TR "node \"d:\Delivery_project\scripts\backup.mjs\"" /RL HIGHEST /F
 *
 * Check scheduled task:
 *   schtasks /Query /TN "DeliveryProject_NightlyBackup" /V /FO LIST
 *
 * Remove scheduled task:
 *   schtasks /Delete /TN "DeliveryProject_NightlyBackup" /F
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');

if (process.argv.includes('--help') || process.argv.includes('-h')) {
  console.log(`
Usage: node scripts/backup.mjs

Creates a custom-format PostgreSQL dump (pg_dump -Fc) with a timestamped
filename and a matching .sha256 checksum file inside BACKUP_DIR (./backups).

Nightly Windows Task Scheduler command (02:00 AM daily):
  schtasks /Create /SC DAILY /TN "DeliveryProject_NightlyBackup" /ST 02:00 /TR "node \\"${path.join(ROOT_DIR, 'scripts', 'backup.mjs')}\\"" /F
`);
  process.exit(0);
}

function readDatabaseUrl() {
  if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
  const envPath = path.join(ROOT_DIR, 'server', '.env');
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const m = line.match(/^DATABASE_URL\s*=\s*(.*)$/);
      if (m) {
        return m[1].trim().replace(/^["']|["']$/g, '');
      }
    }
  }
  throw new Error('DATABASE_URL is not set and could not be found in server/.env');
}

function formatTimestamp(d = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}_` +
    `${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`
  );
}

function hasCommand(cmd) {
  const check = spawnSync(process.platform === 'win32' ? 'where' : 'which', [cmd], {
    stdio: 'ignore',
  });
  return check.status === 0;
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function main() {
  const dbUrlStr = readDatabaseUrl();
  const dbUrl = new URL(dbUrlStr);
  const dbName = dbUrl.pathname.replace(/^\//, '').split('?')[0] || 'express_logistics';
  const dbUser = decodeURIComponent(dbUrl.username || 'postgres');
  const dbPass = decodeURIComponent(dbUrl.password || '');

  // Strip Prisma-only query params like ?schema=public before passing to pg_dump
  const pgUrl = new URL(dbUrlStr);
  pgUrl.searchParams.delete('schema');

  const backupDir = path.resolve(process.env.BACKUP_DIR || path.join(ROOT_DIR, 'backups'));
  fs.mkdirSync(backupDir, { recursive: true });

  const ts = formatTimestamp();
  const dumpFileName = `${dbName}_${ts}.dump`;
  const dumpPath = path.join(backupDir, dumpFileName);
  const checksumPath = `${dumpPath}.sha256`;

  const startMs = Date.now();
  const useLocalPgDump = hasCommand('pg_dump');

  if (useLocalPgDump) {
    console.log(`[backup] Running local pg_dump -Fc for database "${dbName}"...`);
    const res = spawnSync('pg_dump', ['-Fc', '--no-owner', '--no-acl', '-f', dumpPath, pgUrl.toString()], {
      stdio: 'inherit',
      env: { ...process.env, PGPASSWORD: dbPass },
    });
    if (res.status !== 0) {
      throw new Error(`pg_dump failed with exit code ${res.status}`);
    }
  } else {
    const container = process.env.PG_CONTAINER || 'express-logistics-db';
    console.log(`[backup] Local pg_dump not found; running pg_dump -Fc inside container "${container}"...`);
    const res = spawnSync(
      'docker',
      ['exec', '-e', `PGPASSWORD=${dbPass}`, container, 'pg_dump', '-Fc', '--no-owner', '--no-acl', '-U', dbUser, dbName],
      { maxBuffer: 512 * 1024 * 1024 }
    );
    if (res.status !== 0) {
      const stderr = res.stderr ? res.stderr.toString('utf8').trim() : '';
      throw new Error(`docker exec pg_dump failed (exit ${res.status}): ${stderr}`);
    }
    fs.writeFileSync(dumpPath, res.stdout);
  }

  const stats = fs.statSync(dumpPath);
  const checksum = sha256File(dumpPath);
  fs.writeFileSync(checksumPath, `${checksum}  ${dumpFileName}\n`, 'utf8');

  const elapsedMs = Date.now() - startMs;
  console.log('[backup] Backup completed successfully');
  console.log(`  Timestamp : ${ts} UTC`);
  console.log(`  Database  : ${dbName}`);
  console.log(`  Method    : ${useLocalPgDump ? 'local pg_dump' : `docker exec (${process.env.PG_CONTAINER || 'express-logistics-db'})`}`);
  console.log(`  File      : ${dumpPath}`);
  console.log(`  Size      : ${stats.size} bytes`);
  console.log(`  SHA-256   : ${checksum}`);
  console.log(`  Checksum  : ${checksumPath}`);
  console.log(`  Duration  : ${elapsedMs} ms`);
}

try {
  main();
} catch (err) {
  console.error('[backup] ERROR:', err instanceof Error ? err.message : String(err));
  process.exit(1);
}
