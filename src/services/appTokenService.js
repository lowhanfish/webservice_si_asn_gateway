const prisma = require('../helpers/prisma');
const secretCrypto = require('../helpers/secretCrypto');

/**
 * Access token singkat untuk aplikasi (OAuth2 client credentials).
 * Format: sga_<base64url>. Hanya hash SHA-256 yang disimpan di database.
 */

const TOKEN_PREFIX = 'sga_';
const MAX_TTL_SECONDS = Math.min(Math.max(parseInt(process.env.APP_TOKEN_TTL_SECONDS, 10) || 900, 60), 3600);

function looksLikeAppToken(token) {
  return typeof token === 'string' && token.startsWith(TOKEN_PREFIX);
}

async function issue({ credential, scopes, ip }) {
  const now = Date.now();
  const credentialRemaining = Math.floor((new Date(credential.expiresAt).getTime() - now) / 1000);
  const ttl = Math.max(1, Math.min(MAX_TTL_SECONDS, credentialRemaining));
  const accessToken = secretCrypto.randomToken(TOKEN_PREFIX, 32);
  const expiresAt = new Date(now + ttl * 1000);

  await prisma.accessToken.create({
    data: {
      tokenHash: secretCrypto.sha256(accessToken),
      credentialId: credential.id,
      applicationId: credential.applicationId,
      scopes,
      ip,
      expiresAt
    }
  });

  return { accessToken, expiresIn: ttl, expiresAt };
}

/**
 * Memvalidasi access token. Mengembalikan { token, application, credential }
 * atau { error } dengan pesan yang aman ditampilkan.
 */
async function validate(rawToken) {
  if (!looksLikeAppToken(rawToken)) return { error: 'Format access token tidak dikenal' };

  const token = await prisma.accessToken.findUnique({
    where: { tokenHash: secretCrypto.sha256(rawToken) },
    include: { application: true, credential: true }
  });
  const now = new Date();

  if (!token) return { error: 'Access token tidak dikenal' };
  if (token.revokedAt) return { error: 'Access token telah dicabut' };
  if (token.expiresAt <= now) return { error: 'Access token telah kedaluwarsa, minta token baru di POST /oauth/token' };
  if (token.credential.status !== 'ACTIVE' || token.credential.expiresAt <= now) {
    return { error: 'Kredensial pemilik token sudah dicabut atau kedaluwarsa' };
  }
  if (token.application.deletedAt || token.application.status !== 'ACTIVE') {
    return { error: 'Aplikasi pemilik token tidak aktif' };
  }

  return { token, application: token.application, credential: token.credential };
}

// lastUsedAt diperbarui paling sering sekali per menit per kredensial
const lastTouched = new Map();
function touchCredential(credentialId) {
  const now = Date.now();
  if (now - (lastTouched.get(credentialId) || 0) < 60 * 1000) return;
  lastTouched.set(credentialId, now);
  prisma.credential.update({ where: { id: credentialId }, data: { lastUsedAt: new Date() } })
    .catch(err => console.error('[APP TOKEN] Gagal memperbarui lastUsedAt:', err.message));
}

module.exports = { TOKEN_PREFIX, MAX_TTL_SECONDS, looksLikeAppToken, issue, validate, touchCredential };
