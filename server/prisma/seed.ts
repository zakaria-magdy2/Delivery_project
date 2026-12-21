import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});
const prisma = new PrismaClient({
  adapter: new PrismaPg(pool),
});

async function main() {
  console.log('Seeding database...');

  // Create admin user
  const adminPassword = await bcrypt.hash('admin123', 12);
  const admin = await prisma.user.upsert({
    where: { name: 'admin' },
    update: {},
    create: {
      name: 'admin',
      passwordHash: adminPassword,
      role: 'admin',
      isActive: true,
    },
  });
  console.log(`✓ Admin user created: ${admin.name} (id: ${admin.id})`);

  // Create manager user
  const managerPassword = await bcrypt.hash('manager123', 12);
  const manager = await prisma.user.upsert({
    where: { name: 'manager' },
    update: {},
    create: {
      name: 'manager',
      passwordHash: managerPassword,
      role: 'manager',
      isActive: true,
    },
  });
  console.log(`✓ Manager user created: ${manager.name} (id: ${manager.id})`);

  // Create regular user
  const userPassword = await bcrypt.hash('user123', 12);
  const user = await prisma.user.upsert({
    where: { name: 'user' },
    update: {},
    create: {
      name: 'user',
      passwordHash: userPassword,
      role: 'user',
      isActive: true,
    },
  });
  console.log(`✓ User created: ${user.name} (id: ${user.id})`);

  console.log('\nSeeding completed!');
  console.log('\nDefault users:');
  console.log('  admin / admin123 (admin role)');
  console.log('  manager / manager123 (manager role)');
  console.log('  user / user123 (user role)');
}

main()
  .catch((e) => {
    console.error('Seeding failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
