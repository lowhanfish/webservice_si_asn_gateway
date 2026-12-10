const net = require('net');

const TZ = 'Asia/Makassar'; // WITA (UTC+8)

const dateTimeFmt = new Intl.DateTimeFormat('id-ID', {
  timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
});
const dateFmt = new Intl.DateTimeFormat('id-ID', { timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric' });

function fmtDateTime(d) {
  return d ? `${dateTimeFmt.format(new Date(d))} WITA` : '—';
}

function fmtDate(d) {
  return d ? dateFmt.format(new Date(d)) : '—';
}

const APP_STATUS = {
  DRAFT: { label: 'Draft', tone: 'muted' },
  PENDING: { label: 'Menunggu persetujuan', tone: 'warn' },
  ACTIVE: { label: 'Aktif', tone: 'ok' },
  INACTIVE: { label: 'Nonaktif', tone: 'muted' },
  REJECTED: { label: 'Ditolak', tone: 'bad' }
};

const ROLES = {
  ADMIN: 'Administrator',
  OPERATOR: 'Operator',
  AUDITOR: 'Auditor'
};

const OUTCOME = {
  SUCCESS: { label: 'Berhasil', tone: 'ok' },
  FAILURE: { label: 'Gagal', tone: 'bad' },
  INFO: { label: 'Tercatat', tone: 'muted' }
};

const EVENT_LABELS = {
  'admin.login': 'Login admin',
  'admin.logout': 'Logout admin',
  'admin.password_changed': 'Password diubah',
  'session.reauthenticated': 'Password dikonfirmasi',
  'application.created': 'Aplikasi didaftarkan',
  'application.updated': 'Pengaturan aplikasi diubah',
  'application.approved': 'Aplikasi disetujui',
  'application.rejected': 'Aplikasi ditolak',
  'application.deleted': 'Aplikasi dihapus',
  'credential.issued': 'Kredensial diterbitkan',
  'credential.revealed': 'Kredensial dilihat',
  'credential.rotated': 'Kredensial diganti',
  'credential.revoked': 'Kredensial dicabut',
  'user.created': 'Pengguna ditambahkan',
  'user.updated': 'Pengguna diubah',
  'oauth.token_issued': 'Access token diterbitkan',
  'oauth.token_denied': 'Penerbitan token ditolak',
  'security.access_denied': 'Akses ditolak'
};

function credentialState(c) {
  if (c.status === 'REVOKED') return { label: 'Dicabut', tone: 'bad' };
  if (new Date(c.expiresAt) < new Date()) return { label: 'Kedaluwarsa', tone: 'muted' };
  return { label: 'Aktif', tone: 'ok' };
}

/** Memecah textarea menjadi baris unik tanpa spasi kosong */
function splitLines(text) {
  return [...new Set(String(text || '').split(/[\r\n,]+/).map(s => s.trim()).filter(Boolean))];
}

/** Validasi IP / CIDR (IPv4 & IPv6). Mengembalikan pesan error atau null. */
function validateIpList(lines) {
  for (const line of lines) {
    const [ip, prefix] = line.split('/');
    const version = net.isIP(ip);
    if (!version) return `"${line}" bukan IP yang valid`;
    if (prefix !== undefined) {
      const n = Number(prefix);
      const max = version === 4 ? 32 : 128;
      if (!/^\d+$/.test(prefix) || n < 0 || n > max) return `Prefix CIDR "${line}" tidak valid`;
    }
  }
  return null;
}

/** Validasi origin: skema + host + port, tanpa path/wildcard */
function validateOriginList(lines) {
  for (const line of lines) {
    let url;
    try {
      url = new URL(line);
    } catch (e) {
      return `"${line}" bukan URL yang valid`;
    }
    if (!['http:', 'https:'].includes(url.protocol)) return `"${line}" harus memakai http:// atau https://`;
    if (url.origin !== line.replace(/\/$/, '')) return `"${line}" hanya boleh berisi skema, host, dan port (tanpa path)`;
    if (line.includes('*')) return `"${line}" tidak boleh memakai wildcard`;
  }
  return null;
}

function toInt(value, fallback, min, max) {
  const n = parseInt(value, 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(Math.max(n, min), max);
}

module.exports = {
  fmtDateTime,
  fmtDate,
  APP_STATUS,
  ROLES,
  OUTCOME,
  EVENT_LABELS,
  credentialState,
  splitLines,
  validateIpList,
  validateOriginList,
  toInt
};
