const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const prisma = require('../src/helpers/prisma');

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

// Akun legacy (tabel users, x-api-key) tidak lagi dibuat oleh seed sejak Checkpoint 10:
// aplikasi klien kini didaftarkan lewat dashboard /admin dan memakai OAuth2 client credentials.
async function main() {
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
