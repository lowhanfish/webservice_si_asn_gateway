const auditService = require('./auditService');

/**
 * Mencatat penolakan akses ke audit_events tanpa membanjiri database:
 * kejadian yang sama (aplikasi + jenis + alasan) dicatat paling banyak sekali per menit,
 * dengan jumlah penolakan yang terjadi di antaranya.
 */

const WINDOW_MS = 60 * 1000;
const recent = new Map(); // key → { at, suppressed }

function denied({ eventType = 'security.access_denied', applicationId = null, reason, status, req, metadata = {} }) {
  const key = `${eventType}|${applicationId || '-'}|${reason}`;
  const now = Date.now();
  const entry = recent.get(key);

  if (entry && now - entry.at < WINDOW_MS) {
    entry.suppressed += 1;
    return;
  }

  const suppressed = entry ? entry.suppressed : 0;
  recent.set(key, { at: now, suppressed: 0 });
  if (recent.size > 5000) recent.clear();

  auditService.record({
    eventType,
    outcome: 'FAILURE',
    actorType: applicationId ? 'APPLICATION' : 'SYSTEM',
    applicationId,
    message: `${reason} · HTTP ${status} · ${req.method} ${req.originalUrl.split('?')[0]}`.slice(0, 500),
    metadata: { ...metadata, status, ...(suppressed ? { similarInPreviousMinute: suppressed } : {}) },
    req
  });
}

module.exports = { denied };
