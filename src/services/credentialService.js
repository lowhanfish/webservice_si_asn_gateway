const crypto = require('crypto');
const prisma = require('../helpers/prisma');
const secretCrypto = require('../helpers/secretCrypto');
const { normalizeScopes } = require('../config/scopes');

/**
 * Pengelolaan kredensial OAuth2 client credentials milik aplikasi.
 * client_id  : sgw_<32 hex>
 * client_secret : sgs_<base64url> — hanya dikembalikan saat diterbitkan / dilihat ulang
 */

const MAX_VALID_DAYS = 730;

/** Kesalahan input yang aman ditampilkan ke pengguna */
class CredentialInputError extends Error {}

function generateClientId() {
  return `sgw_${crypto.randomBytes(16).toString('hex')}`;
}

async function issue({ applicationId, label, scopes, validDays = 180, createdById = null }) {
  const cleanScopes = normalizeScopes(scopes);
  if (cleanScopes.length === 0) {
    throw new CredentialInputError('Pilih minimal satu izin API (scope)');
  }
  const days = Math.min(Math.max(parseInt(validDays, 10) || 180, 1), MAX_VALID_DAYS);
  const clientSecret = secretCrypto.randomToken('sgs_', 32);

  const credential = await prisma.credential.create({
    data: {
      applicationId,
      label: String(label || 'Kredensial').trim().slice(0, 100) || 'Kredensial',
      clientId: generateClientId(),
      secretHash: secretCrypto.sha256(clientSecret),
      secretEncrypted: secretCrypto.encrypt(clientSecret),
      scopes: cleanScopes,
      expiresAt: new Date(Date.now() + days * 24 * 60 * 60 * 1000),
      createdById
    }
  });

  return { credential, clientSecret };
}

function reveal(credential) {
  return secretCrypto.decrypt(credential.secretEncrypted);
}

/** Mencabut kredensial beserta seluruh access token aktifnya */
async function revoke(credentialId, revokedById = null) {
  const now = new Date();
  await prisma.$transaction([
    prisma.credential.update({
      where: { id: credentialId },
      data: { status: 'REVOKED', revokedAt: now, revokedById }
    }),
    prisma.accessToken.updateMany({
      where: { credentialId, revokedAt: null },
      data: { revokedAt: now }
    })
  ]);
}

/** Ganti kredensial: terbitkan baru dengan label & scope sama, lalu cabut yang lama */
async function rotate(credential, { validDays = 180, createdById = null } = {}) {
  const result = await issue({
    applicationId: credential.applicationId,
    label: credential.label,
    scopes: credential.scopes,
    validDays,
    createdById
  });
  await revoke(credential.id, createdById);
  return result;
}

/** Mencabut semua kredensial & token sebuah aplikasi (saat aplikasi dihapus) */
async function revokeAllForApplication(applicationId, revokedById = null) {
  const now = new Date();
  await prisma.$transaction([
    prisma.credential.updateMany({
      where: { applicationId, status: 'ACTIVE' },
      data: { status: 'REVOKED', revokedAt: now, revokedById }
    }),
    prisma.accessToken.updateMany({
      where: { applicationId, revokedAt: null },
      data: { revokedAt: now }
    })
  ]);
}

module.exports = { CredentialInputError, issue, reveal, revoke, rotate, revokeAllForApplication, MAX_VALID_DAYS };
