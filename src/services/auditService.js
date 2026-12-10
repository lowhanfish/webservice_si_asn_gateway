const prisma = require('../helpers/prisma');

/**
 * Pencatat jejak audit berbasis kejadian (tabel audit_events).
 *
 * Jangan pernah memasukkan secret, access token, password, NIK, atau passphrase
 * ke `message` maupun `metadata`.
 *
 * Contoh:
 *   await auditService.record({
 *     eventType: 'credential.revealed',
 *     outcome: 'INFO',
 *     actorType: 'ADMIN',
 *     actorAdminId: req.admin.id,
 *     applicationId: app.id,
 *     req
 *   });
 */

const OUTCOMES = new Set(['SUCCESS', 'FAILURE', 'INFO']);
const ACTOR_TYPES = new Set(['ADMIN', 'APPLICATION', 'SYSTEM']);

function clientIp(req) {
  if (!req) return null;
  // req.ip menghormati pengaturan 'trust proxy' (lihat server.js)
  const ip = req.ip || req.socket?.remoteAddress || null;
  return ip ? ip.replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i, '$1') : null;
}

async function record({
  eventType,
  outcome = 'INFO',
  actorType = 'SYSTEM',
  actorAdminId = null,
  applicationId = null,
  message = null,
  metadata = null,
  req = null
}) {
  if (!eventType) throw new Error('auditService.record: eventType wajib diisi');

  try {
    await prisma.auditEvent.create({
      data: {
        eventType,
        outcome: OUTCOMES.has(outcome) ? outcome : 'INFO',
        actorType: ACTOR_TYPES.has(actorType) ? actorType : 'SYSTEM',
        actorAdminId,
        applicationId,
        message: message ? String(message).slice(0, 500) : null,
        metadata: metadata ?? undefined,
        ip: clientIp(req),
        userAgent: req?.headers?.['user-agent'] || null
      }
    });
  } catch (err) {
    // Kegagalan audit tidak boleh menggagalkan request utama, tapi harus terlihat di log server.
    console.error('[AUDIT EVENT ERROR] Gagal menyimpan kejadian', eventType, '-', err.message);
  }
}

module.exports = { record, clientIp };
