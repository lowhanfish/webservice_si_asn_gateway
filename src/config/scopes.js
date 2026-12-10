/**
 * Daftar scope (izin API) aplikasi per modul BKN.
 *
 * Aturan:
 * - `<modul>:read`  → request GET / HEAD
 * - `<modul>:write` → request POST / PUT / PATCH / DELETE
 * - Satu modul bisa mencakup beberapa prefix path (misal skp, skp22, kinerjaperiodik).
 * - Path dicocokkan setelah prefix /apisiasn/1.0 atau /api dibuang.
 */

const SCOPE_GROUPS = [
  { module: 'pns', label: 'Data Utama & Riwayat PNS', prefixes: ['/pns'], write: false },
  { module: 'jabatan', label: 'Riwayat Jabatan', prefixes: ['/jabatan'], write: true },
  { module: 'skp', label: 'SKP & Kinerja Periodik', prefixes: ['/skp', '/skp22', '/kinerjaperiodik'], write: true },
  { module: 'angkakredit', label: 'Angka Kredit', prefixes: ['/angkakredit'], write: true },
  { module: 'cpns', label: 'CPNS & Pengadaan', prefixes: ['/cpns', '/pengadaan'], write: true },
  { module: 'diklat', label: 'Diklat & Kursus', prefixes: ['/diklat', '/kursus'], write: true },
  { module: 'hukdis', label: 'Hukuman Disiplin', prefixes: ['/hukdis'], write: true },
  { module: 'kgb', label: 'Kenaikan Gaji Berkala', prefixes: ['/kgb'], write: true },
  { module: 'keluarga', label: 'Data Keluarga', prefixes: ['/keluarga'], write: true },
  { module: 'kompetensi', label: 'Kompetensi', prefixes: ['/kompetensi'], write: true },
  { module: 'penghargaan', label: 'Penghargaan', prefixes: ['/penghargaan'], write: true },
  { module: 'sertifikasi', label: 'Sertifikasi', prefixes: ['/sertifikasi'], write: true },
  { module: 'tubel', label: 'Tugas Belajar', prefixes: ['/tubel'], write: true },
  { module: 'talenta', label: 'Manajemen Talenta', prefixes: ['/partition', '/tm'], write: true },
  { module: 'nonasn', label: 'Non-ASN & IDIS', prefixes: ['/nonasn', '/idis'], write: false },
  { module: 'referensi', label: 'Data Referensi', prefixes: ['/referensi'], write: false },
  { module: 'imut', label: 'I-Mut (Usulan Mutasi)', prefixes: ['/imut'], write: false },
  { module: 'dashboard', label: 'Dashboard & Aktivitas', prefixes: ['/dashboard'], write: true },
  {
    module: 'dokumen',
    label: 'Dokumen & Berkas',
    prefixes: ['/download-dok', '/upload-photo', '/upload-dok', '/upload-dok-rw', '/upload-dok-sk-kp', '/upload-dok-sk-nip'],
    write: true
  }
];

const READ_METHODS = new Set(['GET', 'HEAD']);

/** Semua scope yang valid, misal ['pns:read', 'jabatan:read', 'jabatan:write', ...] */
const ALL_SCOPES = SCOPE_GROUPS.flatMap(g =>
  g.write ? [`${g.module}:read`, `${g.module}:write`] : [`${g.module}:read`]
);

const ALL_SCOPES_SET = new Set(ALL_SCOPES);

function stripGatewayPrefix(path) {
  return path.replace(/^\/(apisiasn\/1\.0|api)(?=\/|$)/, '') || '/';
}

function findGroup(path) {
  const clean = stripGatewayPrefix(path.split('?')[0]);
  return SCOPE_GROUPS.find(g =>
    g.prefixes.some(prefix => clean === prefix || clean.startsWith(`${prefix}/`))
  ) || null;
}

/**
 * Menentukan scope yang dibutuhkan untuk sebuah request.
 * Mengembalikan null jika path tidak termasuk modul mana pun
 * (misal endpoint baru BKN lewat fallback proxy) — pemanggil sebaiknya menolak.
 */
function requiredScope(method, path) {
  const group = findGroup(path);
  if (!group) return null;
  const action = READ_METHODS.has(String(method).toUpperCase()) ? 'read' : 'write';
  if (action === 'write' && !group.write) return null;
  return `${group.module}:${action}`;
}

/** Menyaring daftar scope: hanya yang valid, unik, dan terurut sesuai ALL_SCOPES. */
function normalizeScopes(scopes) {
  const list = Array.isArray(scopes) ? scopes : String(scopes || '').split(/[\s,]+/);
  const wanted = new Set(list.map(s => s.trim()).filter(Boolean));
  return ALL_SCOPES.filter(s => wanted.has(s));
}

function isValidScope(scope) {
  return ALL_SCOPES_SET.has(scope);
}

module.exports = {
  SCOPE_GROUPS,
  ALL_SCOPES,
  requiredScope,
  normalizeScopes,
  isValidScope,
  stripGatewayPrefix
};
