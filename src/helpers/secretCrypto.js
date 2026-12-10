const crypto = require('crypto');

/**
 * Helper kriptografi untuk kredensial aplikasi & sesi dashboard.
 * - sha256(): hash satu arah untuk verifikasi (secret, token sesi, access token)
 * - encrypt()/decrypt(): AES-256-GCM agar client_secret bisa ditampilkan ulang ("Lihat / Salin")
 */

function getKey() {
  const raw = (process.env.CREDENTIAL_ENCRYPTION_KEY || '').trim();
  const key = Buffer.from(raw, 'hex');
  if (key.length !== 32) {
    throw new Error('CREDENTIAL_ENCRYPTION_KEY di .env harus 64 karakter hex (32 byte)');
  }
  return key;
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function encrypt(plainText) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv, tag, encrypted].map(b => b.toString('base64')).join(':');
}

function decrypt(payload) {
  const [iv, tag, data] = String(payload).split(':').map(p => Buffer.from(p, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function randomToken(prefix = '', bytes = 32) {
  return `${prefix}${crypto.randomBytes(bytes).toString('base64url')}`;
}

/** Perbandingan string aman dari timing attack */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

module.exports = { sha256, encrypt, decrypt, randomToken, safeEqual, getKey };
