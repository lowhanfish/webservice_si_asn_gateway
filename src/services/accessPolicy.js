const net = require('net');

/**
 * Pemeriksaan IP / Origin per aplikasi dan pembatas laju (rate limit) in-memory.
 *
 * Catatan: penghitung disimpan di memori proses. Jika gateway dijalankan lebih dari
 * satu instance, batas berlaku per instance. Kuota 24 jam diinisialisasi dari
 * api_access_logs saat pertama kali aplikasi terlihat oleh proses ini.
 */

function normalizeIp(ip) {
  if (!ip) return null;
  const clean = String(ip).trim();
  // IPv4-mapped IPv6 (::ffff:1.2.3.4) → 1.2.3.4
  const mapped = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  return mapped ? mapped[1] : clean;
}

function lines(text) {
  return String(text || '').split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean);
}

const blockListCache = new Map(); // allowedIps text → BlockList

function buildBlockList(allowedIps) {
  if (blockListCache.has(allowedIps)) return blockListCache.get(allowedIps);
  const list = new net.BlockList();
  for (const entry of lines(allowedIps)) {
    const [ip, prefix] = entry.split('/');
    const type = net.isIP(ip) === 6 ? 'ipv6' : 'ipv4';
    if (!net.isIP(ip)) continue;
    if (prefix !== undefined) list.addSubnet(ip, Number(prefix), type);
    else list.addAddress(ip, type);
  }
  if (blockListCache.size > 500) blockListCache.clear();
  blockListCache.set(allowedIps, list);
  return list;
}

function ipAllowed(allowedIps, clientIp) {
  if (!lines(allowedIps).length) return true;
  const ip = normalizeIp(clientIp);
  const version = net.isIP(ip || '');
  if (!version) return false;
  return buildBlockList(allowedIps).check(ip, version === 6 ? 'ipv6' : 'ipv4');
}

function requestOrigin(req) {
  const raw = req.headers.origin || req.headers.referer;
  if (!raw) return null;
  try {
    return new URL(raw).origin;
  } catch (e) {
    return null;
  }
}

function originAllowed(allowedOrigins, req) {
  const allowed = lines(allowedOrigins).map(o => o.replace(/\/$/, '').toLowerCase());
  if (!allowed.length) return true;
  const origin = requestOrigin(req);
  return !!origin && allowed.includes(origin.toLowerCase());
}

/**
 * Mengembalikan null jika diizinkan, atau alasan penolakan.
 */
function checkNetwork(application, req) {
  if (!ipAllowed(application.allowedIps, req.ip)) {
    return `IP ${normalizeIp(req.ip) || 'tidak dikenal'} tidak termasuk daftar IP yang diizinkan untuk aplikasi ini`;
  }
  if (!originAllowed(application.allowedOrigins, req)) {
    return 'Header Origin/Referer tidak sesuai dengan URL asal yang diizinkan untuk aplikasi ini';
  }
  return null;
}

// ===================== RATE LIMIT =====================

const MINUTE = 60 * 1000;
const DAY_MINUTES = 24 * 60;
const counters = new Map(); // applicationId → { buckets: Map<minute, count>, concurrent, seeded }

function stateFor(applicationId) {
  let state = counters.get(applicationId);
  if (!state) {
    state = { buckets: new Map(), concurrent: 0, seeded: false, seeding: null };
    counters.set(applicationId, state);
  }
  return state;
}

function currentMinute() {
  return Math.floor(Date.now() / MINUTE);
}

function prune(state, nowMinute) {
  for (const minute of state.buckets.keys()) {
    if (minute <= nowMinute - DAY_MINUTES) state.buckets.delete(minute);
  }
}

/** Isi awal kuota 24 jam dari log akses (sekali per aplikasi per proses) */
async function seedFromLogs(applicationId, prisma) {
  const state = stateFor(applicationId);
  if (state.seeded) return;
  if (!state.seeding) {
    state.seeding = prisma.apiAccessLog.count({
      where: { applicationId, createdAt: { gte: new Date(Date.now() - DAY_MINUTES * MINUTE) } }
    }).then(count => {
      // Masukkan ke bucket tertua yang masih dalam jendela 24 jam
      const oldest = currentMinute() - DAY_MINUTES + 1;
      state.buckets.set(oldest, (state.buckets.get(oldest) || 0) + count);
      state.seeded = true;
    }).catch(() => {
      state.seeded = true; // jangan blokir request bila DB sedang bermasalah
    });
  }
  await state.seeding;
}

/**
 * Memeriksa dan mencatat satu permintaan.
 * Mengembalikan { ok: true, release } atau { ok: false, reason, retryAfter }.
 */
async function acquire(application, prisma) {
  await seedFromLogs(application.id, prisma);
  const state = stateFor(application.id);
  const nowMinute = currentMinute();
  prune(state, nowMinute);

  const thisMinute = state.buckets.get(nowMinute) || 0;
  if (thisMinute >= application.rateLimitPerMinute) {
    const retryAfter = Math.max(1, Math.ceil(((nowMinute + 1) * MINUTE - Date.now()) / 1000));
    return { ok: false, reason: `Batas ${application.rateLimitPerMinute} permintaan/menit terlampaui`, retryAfter };
  }

  let daily = 0;
  for (const count of state.buckets.values()) daily += count;
  if (daily >= application.quotaPerDay) {
    // Perkiraan kapan bucket tertua keluar dari jendela 24 jam
    const oldest = Math.min(...state.buckets.keys());
    const retryAfter = Math.max(60, Math.ceil(((oldest + DAY_MINUTES) * MINUTE - Date.now()) / 1000));
    return { ok: false, reason: `Kuota ${application.quotaPerDay} permintaan/24 jam habis`, retryAfter };
  }

  if (state.concurrent >= application.maxConcurrent) {
    return { ok: false, reason: `Batas ${application.maxConcurrent} proses bersamaan tercapai`, retryAfter: 2 };
  }

  state.buckets.set(nowMinute, thisMinute + 1);
  state.concurrent += 1;
  let released = false;
  return {
    ok: true,
    release() {
      if (released) return;
      released = true;
      state.concurrent = Math.max(0, state.concurrent - 1);
    }
  };
}

function resetCounters() {
  counters.clear();
}

module.exports = { checkNetwork, ipAllowed, originAllowed, normalizeIp, acquire, resetCounters };
