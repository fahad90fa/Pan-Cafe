/**
 * First-run seed: one admin account (forced password change), a couple of
 * tariffs, demo computers and a handful of shop products.
 * Idempotent — safe to run more than once.
 */
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

async function main() {
  const adminExists = await prisma.staffUser.findUnique({ where: { username: 'admin' } });
  if (!adminExists) {
    await prisma.staffUser.create({
      data: {
        username: 'admin',
        displayName: 'Administrator',
        role: 'ADMIN',
        passwordHash: await bcrypt.hash('ChangeMe123!', 12),
        mustChangePassword: true,
      },
    });
    console.log('Created admin user  ->  username: admin  password: ChangeMe123!');
    console.log('You will be forced to change this password on first login.');
  }

  const tariffs = [
    { name: 'Standard Hourly', kind: 'HOURLY', pricePerHour: 20000, isDefault: true },
    { name: 'Gaming Hourly', kind: 'HOURLY', pricePerHour: 30000 },
    {
      name: '3 Hour Package',
      kind: 'PACKAGE',
      pricePerHour: 0,
      fixedMinutes: 180,
      fixedPrice: 50000,
      description: 'Best value bundle',
    },
  ];
  for (const t of tariffs) {
    await prisma.tariff.upsert({ where: { name: t.name }, update: {}, create: t });
  }

  for (let i = 1; i <= 8; i++) {
    const name = `PC-${String(i).padStart(2, '0')}`;
    await prisma.computer.upsert({
      where: { name },
      update: {},
      create: { name, zone: i <= 4 ? 'Gaming' : 'Browsing' },
    });
  }

  const products = [
    { name: 'Coca Cola 500ml', category: 'Drinks', purchasePrice: 8000, salePrice: 12000, stockQty: 48 },
    { name: 'Lays Chips', category: 'Snacks', purchasePrice: 5000, salePrice: 8000, stockQty: 36 },
    { name: 'Coffee', category: 'Drinks', purchasePrice: 6000, salePrice: 15000, stockQty: 100 },
    { name: 'Instant Noodles', category: 'Food', purchasePrice: 9000, salePrice: 15000, stockQty: 24 },
  ];
  for (const p of products) {
    await prisma.product.upsert({ where: { name: p.name }, update: {}, create: p });
  }

  console.log('Seed complete.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
