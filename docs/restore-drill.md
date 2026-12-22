# Backup & Restore Drill

## 1. Automated Nightly Backup (`scripts/backup.mjs`)

`scripts/backup.mjs` runs `pg_dump -Fc --no-owner --no-acl` against `DATABASE_URL` (read from env or `server/.env`), falling back to `docker exec <container> pg_dump -Fc` (`express-logistics-db` by default) when local `pg_dump` is not on `PATH`. It outputs:

- `backups/<dbname>_<YYYYMMDD_HHMMSS>.dump`
- `backups/<dbname>_<YYYYMMDD_HHMMSS>.dump.sha256`

Run manually:

```powershell
node scripts/backup.mjs
```

### Schedule Nightly on Windows (Task Scheduler, 02:00 AM daily)

```powershell
schtasks /Create /SC DAILY /TN "DeliveryProject_NightlyBackup" /ST 02:00 /TR "node \"d:\Delivery_project\scripts\backup.mjs\"" /RL HIGHEST /F
```

Inspect or remove the scheduled task:

```powershell
schtasks /Query /TN "DeliveryProject_NightlyBackup" /V /FO LIST
schtasks /Delete /TN "DeliveryProject_NightlyBackup" /F
```

---

## 2. Restore Drill Procedure

### Step A — Verify the SHA-256 Checksum

```powershell
$dump = "backups\express_logistics_20261221_211204.dump"
$expected = (Get-Content "$dump.sha256").Split(' ')[0].Trim()
$actual = (Get-FileHash $dump -Algorithm SHA256).Hash.ToLower()
if ($expected -ne $actual) { throw "Checksum mismatch!" }
Write-Host "Checksum OK: $actual"
```

### Step B — Restore into a Fresh Database

Using Docker container `express-logistics-db`:

```powershell
docker exec express-logistics-db psql -U postgres -c "DROP DATABASE IF EXISTS express_logistics_restore_drill;" -c "CREATE DATABASE express_logistics_restore_drill;"
docker cp $dump "express-logistics-db:/tmp/drill.dump"
docker exec express-logistics-db pg_restore --no-owner --no-acl -U postgres -d express_logistics_restore_drill /tmp/drill.dump
docker exec express-logistics-db rm /tmp/drill.dump
```

Or with local `psql` / `pg_restore`:

```powershell
psql -U postgres -h localhost -c "CREATE DATABASE express_logistics_restore_drill;"
pg_restore --no-owner --no-acl -U postgres -h localhost -d express_logistics_restore_drill $dump
```

### Step C — Point the App at the Restored Database

Update `server/.env`:

```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/express_logistics_restore_drill?schema=public"
```

Start the server (`npm --prefix server run start` or `dev`) and check `GET http://localhost:3001/api/health` returns `{ "success": true, "status": "ok", "db": "connected" }`.

### Step D — Verify Row Counts & Day Totals

```sql
SELECT tablename,
       (xpath('/row/cnt/text()', query_to_xml(format('SELECT count(*) AS cnt FROM %I.%I', schemaname, tablename), false, true, '')))[1]::text::int AS row_count
FROM pg_tables
WHERE schemaname = 'public'
ORDER BY tablename;

SELECT COALESCE(to_char("shippingDate", 'YYYY-MM-DD'), 'NULL') AS day,
       status,
       COUNT(*) AS orders,
       ROUND(SUM("codAmount")::numeric, 2) AS cod_total,
       ROUND(SUM(COALESCE("collectedAmount", 0))::numeric, 2) AS collected_total
FROM orders
GROUP BY 1, 2
ORDER BY 1, 2;
```

### Step E — Clean Up Temporary Drill Database

```powershell
docker exec express-logistics-db psql -U postgres -c "DROP DATABASE IF EXISTS express_logistics_restore_drill;"
```

---

## 3. Recorded Drill Execution (`2026-12-21`)

- **PostgreSQL**: `PostgreSQL 16.15 on x86_64-pc-linux-musl, compiled by gcc (Alpine 15.2.0) 15.2.0, 64-bit` (container `express-logistics-db`)
- **Timestamp**: `20261221_211204 UTC`
- **Source DB**: `express_logistics`
- **Backup file**: `backups/express_logistics_20261221_211204.dump`
- **Size**: `56,576 bytes`
- **SHA-256**: `ad667cfab9519ea5a30c70459097660693391af7e4541a598028390fcf73331c`
- **Checksum verification**: `SHA_MATCH=True`
- **Dump duration**: `1,205 ms`
- **Restore exit code**: `0` (`pg_restore --no-owner --no-acl`)
- **App / Prisma 7 connect check on restored DB**: `PRISMA_DRILL_CONNECT=OK { orders: 58, users: 3, companies: 2 }`

### Row Counts per Table (Source vs Restored)

| Table | Source (`express_logistics`) | Restored (`express_logistics_restore_drill`) | Match |
|---|---:|---:|:---:|
| `_prisma_migrations` | 14 | 14 | ✅ |
| `archive_orders` | 0 | 0 | ✅ |
| `audit_logs` | 11 | 11 | ✅ |
| `companies` | 2 | 2 | ✅ |
| `couriers` | 3 | 3 | ✅ |
| `orders` | 58 | 58 | ✅ |
| `return_transactions` | 0 | 0 | ✅ |
| `settings` | 1 | 1 | ✅ |
| `settlements` | 0 | 0 | ✅ |
| `sheets` | 3 | 3 | ✅ |
| `sync_logs` | 0 | 0 | ✅ |
| `timeline_events` | 147 | 147 | ✅ |
| `users` | 3 | 3 | ✅ |

### Day Totals Comparison (`orders` grouped by `shippingDate` & `status`)

| Day | Status | Orders (Source) | Orders (Restored) | COD Total | Collected Total | Match |
|---|---|---:|---:|---:|---:|:---:|
| `2026-10-14` | `BL` | 1 | 1 | 0.00 | 0.00 | ✅ |
| `2026-10-14` | `OD` | 42 | 42 | 19,515.00 | 0.00 | ✅ |
| `2026-10-14` | `OK` | 6 | 6 | 4,288.00 | 3,828.00 | ✅ |
| `2026-10-14` | `CANCELLED` | 1 | 1 | 749.00 | 0.00 | ✅ |
| `2026-10-14` | `CR` | 3 | 3 | 1,507.00 | 0.00 | ✅ |
| `2026-10-14` | `POSTPONED` | 2 | 2 | 959.00 | 0.00 | ✅ |
| `2026-10-14` | `FOLLOW` | 3 | 3 | 3,296.00 | 0.00 | ✅ |
| **Total** | | **58** | **58** | **30,314.00** | **3,828.00** | ✅ |

Temporary database `express_logistics_restore_drill` was dropped after verification.
