const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const prisma = require('../src/helpers/prisma');

async function seedLegacyUser() {
  const username = 'kikensbatara';
  const email = 'kikensbatara@gateway.local';
  const rawPassword = 'cocodark';

  // Cek apakah user sudah ada
  const existingUser = await prisma.user.findFirst({
    where: {
      OR: [{ username }, { email }]
    }
  });

  const hashedPassword = await bcrypt.hash(rawPassword, 10);
  const apiKey = `gw_${crypto.randomBytes(24).toString('hex')}`;

  if (existingUser) {
    // Update password dan role ke ADMIN
    const updated = await prisma.user.update({
      where: { id: existingUser.id },
      data: {
        password: hashedPassword,
        role: 'ADMIN',
        status: 'ACTIVE'
      }
    });
    console.log(`✅ User ${updated.username} berhasil diperbarui dengan role ADMIN!`);
    console.log(`🔑 API Key: ${updated.apiKey}`);
    return;
  }

  // Buat user baru
  const user = await prisma.user.create({
    data: {
      name: 'Kiken S Batara',
      username,
      email,
      password: hashedPassword,
      appName: 'Master Gateway Admin',
      purpose: 'Administrator Sistem Gateway SIASN',
      allowedDomains: '*',
      apiKey,
      role: 'ADMIN',
      status: 'ACTIVE'
    }
  });

  console.log('==================================================');
  console.log('🎉 Akun Master Admin berhasil dibuat:');
  console.log(`👤 Name     : ${user.name}`);
  console.log(`🆔 Username : ${user.username}`);
  console.log(`📧 Email    : ${user.email}`);
  console.log(`🏷️ Role     : ${user.role}`);
  console.log(`🔑 API Key  : ${user.apiKey}`);
  console.log('==================================================');
}

/**
 * Akun dashboard admin (Checkpoint 9).
 * Kredensial diambil dari .env: SEED_ADMIN_USERNAME, SEED_ADMIN_NAME, SEED_ADMIN_EMAIL, SEED_ADMIN_PASSWORD.
 * - Jika SEED_ADMIN_PASSWORD kosong, password acak dibuat dan ditampilkan SEKALI di terminal.
 * - Akun yang sudah ada tidak diubah password-nya, kecuali SEED_ADMIN_RESET_PASSWORD=true.
 */
async function seedAdminUser() {
  const username = process.env.SEED_ADMIN_USERNAME || 'admin';
  const name = process.env.SEED_ADMIN_NAME || 'Administrator Gateway';
  const email = process.env.SEED_ADMIN_EMAIL || null;
  const resetPassword = process.env.SEED_ADMIN_RESET_PASSWORD === 'true';

  const existing = await prisma.adminUser.findUnique({ where: { username } });
  if (existing && !resetPassword) {
    console.log(`ℹ️  Admin dashboard "${username}" sudah ada, password tidak diubah.`);
    return;
  }

  const generated = !process.env.SEED_ADMIN_PASSWORD;
  const rawPassword = process.env.SEED_ADMIN_PASSWORD || crypto.randomBytes(12).toString('base64url');
  if (rawPassword.length < 10) {
    throw new Error('SEED_ADMIN_PASSWORD minimal 10 karakter');
  }
  const passwordHash = await bcrypt.hash(rawPassword, 12);

  if (existing) {
    await prisma.adminUser.update({
      where: { id: existing.id },
      data: { passwordHash, role: 'ADMIN', status: 'ACTIVE' }
    });
    console.log(`✅ Password admin dashboard "${username}" berhasil di-reset.`);
  } else {
    await prisma.adminUser.create({
      data: { name, username, email, passwordHash, role: 'ADMIN', status: 'ACTIVE' }
    });
    console.log(`🎉 Admin dashboard "${username}" berhasil dibuat.`);
  }

  if (generated) {
    console.log('==================================================');
    console.log(`🔐 Password admin dashboard (simpan sekarang, tidak ditampilkan lagi):`);
    console.log(`   ${rawPassword}`);
    console.log('==================================================');
  }
}

async function main() {
  await seedLegacyUser();
  await seedAdminUser();
}

main()
  .catch((e) => {
    console.error('❌ Gagal membuat akun seed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
