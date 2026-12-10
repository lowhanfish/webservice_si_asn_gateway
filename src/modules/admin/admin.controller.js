const bcrypt = require('bcryptjs');
const prisma = require('../../helpers/prisma');
const auditService = require('../../services/auditService');
const credentialService = require('../../services/credentialService');
const { SCOPE_GROUPS, normalizeScopes } = require('../../config/scopes');
const auth = require('./adminAuth');
const h = require('./admin.helpers');

const PAGE_SIZE = 20;

function audit(req, data) {
  return auditService.record({ actorType: 'ADMIN', actorAdminId: req.admin?.id || null, req, ...data });
}

function notFound(res) {
  return res.status(404).render('error', { title: 'Tidak ditemukan', message: 'Data yang Anda cari tidak ada atau sudah dihapus.' });
}

/** Aplikasi yang boleh dilihat akun ini (operator hanya miliknya sendiri) */
function appScope(admin) {
  const where = { deletedAt: null };
  if (admin.role === 'OPERATOR') where.ownerId = admin.id;
  return where;
}

async function findApp(req, id) {
  return prisma.application.findFirst({
    where: { id, ...appScope(req.admin) },
    include: { owner: true, reviewedBy: true, createdBy: true }
  });
}

// ===================== LOGIN =====================

exports.loginPage = (req, res) => {
  if (req.admin) return res.redirect('/admin/');
  res.render('login', { title: 'Masuk', username: '' });
};

exports.login = async (req, res) => {
  const username = String(req.body.username || '').trim();
  const password = String(req.body.password || '');
  const key = auth.attemptKey(req, username);

  if (auth.isLocked(key)) {
    await auditService.record({ eventType: 'admin.login', outcome: 'FAILURE', actorType: 'SYSTEM', message: `Login dikunci sementara untuk "${username}"`, req });
    res.locals.flash = { type: 'error', message: 'Terlalu banyak percobaan gagal. Coba lagi dalam 15 menit.' };
    return res.status(429).render('login', { title: 'Masuk', username });
  }

  const user = username ? await prisma.adminUser.findUnique({ where: { username } }) : null;
  const valid = user && user.status === 'ACTIVE' && await bcrypt.compare(password, user.passwordHash);

  if (!valid) {
    auth.registerFailure(key);
    await auditService.record({
      eventType: 'admin.login', outcome: 'FAILURE', actorType: user ? 'ADMIN' : 'SYSTEM',
      actorAdminId: user?.id || null, message: `Login gagal untuk "${username}"`, req
    });
    res.locals.flash = { type: 'error', message: 'Username atau password salah, atau akun dinonaktifkan.' };
    return res.status(401).render('login', { title: 'Masuk', username });
  }

  auth.loginAttempts.delete(key);
  await auth.createSession(req, res, user);
  await prisma.adminUser.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await auditService.record({ eventType: 'admin.login', outcome: 'SUCCESS', actorType: 'ADMIN', actorAdminId: user.id, message: 'Sesi dashboard berhasil dibuat', req });
  auth.setFlash(res, 'ok', 'Login berhasil. Selamat datang kembali.');
  res.redirect('/admin/');
};

exports.logout = async (req, res) => {
  if (req.admin) await audit(req, { eventType: 'admin.logout', outcome: 'SUCCESS' });
  await auth.destroySession(req, res);
  auth.setFlash(res, 'info', 'Anda telah keluar.');
  res.redirect('/admin/login');
};

// ===================== RINGKASAN =====================

exports.dashboard = async (req, res) => {
  const scope = appScope(req.admin);
  const in30Days = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000);
  const since7 = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const logWhere = req.admin.role === 'OPERATOR' ? { application: { ownerId: req.admin.id } } : {};

  const [activeApps, pendingApps, totalRequests, failed7, expiring, recentLogs, trendRows] = await Promise.all([
    prisma.application.count({ where: { ...scope, status: 'ACTIVE' } }),
    prisma.application.count({ where: { ...scope, status: 'PENDING' } }),
    prisma.apiAccessLog.count({ where: logWhere }),
    prisma.apiAccessLog.count({ where: { ...logWhere, createdAt: { gte: since7 }, statusCode: { gte: 400 } } }),
    prisma.credential.findMany({
      where: { status: 'ACTIVE', expiresAt: { gt: new Date(), lte: in30Days }, application: scope },
      include: { application: true },
      orderBy: { expiresAt: 'asc' },
      take: 8
    }),
    prisma.apiAccessLog.findMany({
      where: logWhere,
      include: { application: true, user: true },
      orderBy: { createdAt: 'desc' },
      take: 8
    }),
    req.admin.role === 'OPERATOR'
      ? prisma.$queryRaw`
          SELECT DATE(CONVERT_TZ(l.createdAt, '+00:00', '+08:00')) AS d,
                 COUNT(*) AS total, SUM(l.statusCode < 400) AS ok
          FROM api_access_logs l JOIN applications a ON a.id = l.applicationId
          WHERE l.createdAt >= ${since7} AND a.ownerId = ${req.admin.id}
          GROUP BY d ORDER BY d`
      : prisma.$queryRaw`
          SELECT DATE(CONVERT_TZ(createdAt, '+00:00', '+08:00')) AS d,
                 COUNT(*) AS total, SUM(statusCode < 400) AS ok
          FROM api_access_logs
          WHERE createdAt >= ${since7}
          GROUP BY d ORDER BY d`
  ]);

  // Lengkapi 7 hari terakhir (hari tanpa data = 0)
  const byDay = new Map(trendRows.map(r => [new Date(r.d).toISOString().slice(0, 10), r]));
  const trend = [];
  for (let i = 6; i >= 0; i--) {
    const day = new Date(Date.now() + 8 * 60 * 60 * 1000 - i * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const row = byDay.get(day);
    const total = Number(row?.total || 0);
    const ok = Number(row?.ok || 0);
    trend.push({ day: `${day.slice(8, 10)}/${day.slice(5, 7)}`, total, ok, failed: total - ok });
  }
  const maxTrend = Math.max(1, ...trend.map(t => t.total));

  res.render('dashboard', {
    title: 'Ringkasan', nav: 'dashboard',
    stats: { activeApps, pendingApps, totalRequests, failed7 },
    expiring, recentLogs, trend, maxTrend
  });
};

// ===================== APLIKASI =====================

exports.listApps = async (req, res) => {
  const q = String(req.query.q || '').trim();
  const status = String(req.query.status || '');
  const page = h.toInt(req.query.page, 1, 1, 10000);
  const where = { ...appScope(req.admin) };
  if (h.APP_STATUS[status]) where.status = status;
  if (q) where.OR = [{ name: { contains: q } }, { institution: { contains: q } }];

  const [total, apps] = await Promise.all([
    prisma.application.count({ where }),
    prisma.application.findMany({
      where,
      include: { owner: true, _count: { select: { credentials: { where: { status: 'ACTIVE' } } } } },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE
    })
  ]);

  res.render('apps/list', {
    title: 'Aplikasi', nav: 'apps', apps, q, status, page, total,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE))
  });
};

async function operatorOptions() {
  return prisma.adminUser.findMany({
    where: { role: 'OPERATOR', status: 'ACTIVE' },
    orderBy: { name: 'asc' }
  });
}

function readAppForm(body) {
  const allowedIps = h.splitLines(body.allowedIps);
  const allowedOrigins = h.splitLines(body.allowedOrigins).map(o => o.replace(/\/$/, ''));
  const form = {
    name: String(body.name || '').trim().slice(0, 100),
    institution: String(body.institution || '').trim().slice(0, 150),
    purpose: String(body.purpose || '').trim().slice(0, 2000),
    allowedIps: allowedIps.join('\n'),
    allowedOrigins: allowedOrigins.join('\n'),
    ownerId: body.ownerId ? parseInt(body.ownerId, 10) || null : null,
    requestedScopes: normalizeScopes([].concat(body.scopes || []))
  };
  let error = null;
  if (!form.name || !form.institution) error = 'Nama aplikasi dan instansi wajib diisi.';
  else error = h.validateIpList(allowedIps) || h.validateOriginList(allowedOrigins);
  return { form, error };
}

exports.newAppPage = async (req, res) => {
  res.render('apps/new', {
    title: 'Daftarkan aplikasi', nav: 'apps',
    form: { name: '', institution: '', purpose: '', allowedIps: '', allowedOrigins: '', ownerId: null, requestedScopes: [] },
    operators: await operatorOptions(), scopeGroups: SCOPE_GROUPS
  });
};

exports.createApp = async (req, res) => {
  const { form, error } = readAppForm(req.body);
  if (error) {
    res.locals.flash = { type: 'error', message: error };
    return res.status(400).render('apps/new', {
      title: 'Daftarkan aplikasi', nav: 'apps', form, operators: await operatorOptions(), scopeGroups: SCOPE_GROUPS
    });
  }

  const isOperator = req.admin.role === 'OPERATOR';
  const app = await prisma.application.create({
    data: {
      name: form.name,
      institution: form.institution,
      purpose: form.purpose || null,
      allowedIps: form.allowedIps || null,
      allowedOrigins: form.allowedOrigins || null,
      requestedScopes: form.requestedScopes,
      // Operator mengajukan (PENDING, miliknya sendiri); admin langsung mengaktifkan
      status: isOperator ? 'PENDING' : 'ACTIVE',
      ownerId: isOperator ? req.admin.id : form.ownerId,
      createdById: req.admin.id,
      reviewedById: isOperator ? null : req.admin.id,
      reviewedAt: isOperator ? null : new Date()
    }
  });

  await audit(req, { eventType: 'application.created', outcome: 'SUCCESS', applicationId: app.id, message: `Aplikasi "${app.name}" didaftarkan` });
  auth.setFlash(res, 'ok', isOperator
    ? 'Pengajuan aplikasi terkirim dan menunggu persetujuan admin.'
    : 'Aplikasi berhasil didaftarkan. Terbitkan kredensial agar aplikasi dapat mengakses API.');
  res.redirect(`/admin/apps/${app.id}`);
};

async function renderAppDetail(req, res, app, extra = {}) {
  const [credentials, activeTokens, operators, requestCount] = await Promise.all([
    prisma.credential.findMany({
      where: { applicationId: app.id },
      include: { createdBy: true },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }]
    }),
    prisma.accessToken.count({ where: { applicationId: app.id, revokedAt: null, expiresAt: { gt: new Date() } } }),
    operatorOptions(),
    prisma.apiAccessLog.count({ where: { applicationId: app.id } })
  ]);

  res.render('apps/detail', {
    title: app.name, nav: 'apps', app, credentials, activeTokens, operators, requestCount,
    scopeGroups: SCOPE_GROUPS, revealed: null, issued: null, ...extra
  });
}

exports.appDetail = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);
  await renderAppDetail(req, res, app);
};

exports.updateApp = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);

  const { form, error } = readAppForm(req.body);
  if (error) {
    res.locals.flash = { type: 'error', message: error };
    return renderAppDetail(req, res, app);
  }

  const status = ['ACTIVE', 'INACTIVE'].includes(req.body.status) && ['ACTIVE', 'INACTIVE'].includes(app.status)
    ? req.body.status : app.status;

  await prisma.application.update({
    where: { id: app.id },
    data: {
      name: form.name,
      institution: form.institution,
      purpose: form.purpose || null,
      allowedIps: form.allowedIps || null,
      allowedOrigins: form.allowedOrigins || null,
      ownerId: form.ownerId,
      status,
      rateLimitPerMinute: h.toInt(req.body.rateLimitPerMinute, app.rateLimitPerMinute, 1, 10000),
      quotaPerDay: h.toInt(req.body.quotaPerDay, app.quotaPerDay, 1, 10000000),
      maxConcurrent: h.toInt(req.body.maxConcurrent, app.maxConcurrent, 1, 100)
    }
  });

  await audit(req, {
    eventType: 'application.updated', outcome: 'SUCCESS', applicationId: app.id,
    metadata: status !== app.status ? { statusFrom: app.status, statusTo: status } : null
  });
  auth.setFlash(res, 'ok', 'Pengaturan aplikasi disimpan.');
  res.redirect(`/admin/apps/${app.id}`);
};

exports.reviewApp = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);
  if (app.status !== 'PENDING') {
    auth.setFlash(res, 'error', 'Aplikasi ini tidak sedang menunggu persetujuan.');
    return res.redirect(`/admin/apps/${app.id}`);
  }

  const approve = req.body.decision === 'approve';
  const note = String(req.body.reviewNote || '').trim().slice(0, 1000) || null;
  if (!approve && !note) {
    auth.setFlash(res, 'error', 'Isi alasan penolakan.');
    return res.redirect(`/admin/apps/${app.id}`);
  }

  await prisma.application.update({
    where: { id: app.id },
    data: { status: approve ? 'ACTIVE' : 'REJECTED', reviewNote: note, reviewedById: req.admin.id, reviewedAt: new Date() }
  });
  await audit(req, { eventType: approve ? 'application.approved' : 'application.rejected', outcome: 'SUCCESS', applicationId: app.id, message: note });
  auth.setFlash(res, 'ok', approve ? 'Aplikasi disetujui. Terbitkan kredensial untuk aplikasi ini.' : 'Pengajuan aplikasi ditolak.');
  res.redirect(`/admin/apps/${app.id}`);
};

exports.deleteApp = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);
  if (req.body.confirmName !== app.name) {
    auth.setFlash(res, 'error', 'Ketik nama aplikasi persis untuk mengonfirmasi penghapusan.');
    return res.redirect(`/admin/apps/${app.id}`);
  }
  await credentialService.revokeAllForApplication(app.id, req.admin.id);
  await prisma.application.update({ where: { id: app.id }, data: { deletedAt: new Date(), status: 'INACTIVE' } });
  await audit(req, { eventType: 'application.deleted', outcome: 'SUCCESS', applicationId: app.id, message: `Aplikasi "${app.name}" dihapus` });
  auth.setFlash(res, 'ok', `Aplikasi "${app.name}" dihapus. Seluruh kredensial dan token dicabut.`);
  res.redirect('/admin/apps');
};

// ===================== KREDENSIAL =====================

exports.issueCredential = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);
  if (app.status !== 'ACTIVE') {
    auth.setFlash(res, 'error', 'Kredensial hanya dapat diterbitkan untuk aplikasi berstatus Aktif.');
    return res.redirect(`/admin/apps/${app.id}`);
  }

  let issued;
  try {
    issued = await credentialService.issue({
      applicationId: app.id,
      label: req.body.label,
      scopes: [].concat(req.body.scopes || []),
      validDays: req.body.validDays,
      createdById: req.admin.id
    });
  } catch (err) {
    if (!(err instanceof credentialService.CredentialInputError)) throw err;
    auth.setFlash(res, 'error', err.message);
    return res.redirect(`/admin/apps/${app.id}`);
  }

  const { credential, clientSecret } = issued;
  await audit(req, {
    eventType: 'credential.issued', outcome: 'SUCCESS', applicationId: app.id,
    metadata: { clientId: credential.clientId, scopes: credential.scopes, expiresAt: credential.expiresAt }
  });
  res.locals.flash = { type: 'ok', message: 'Kredensial diterbitkan. Salin Client Secret sekarang dan simpan di backend aplikasi.' };
  await renderAppDetail(req, res, app, { issued: { clientId: credential.clientId, clientSecret } });
};

async function findCredential(app, credentialId) {
  return prisma.credential.findFirst({ where: { id: credentialId, applicationId: app.id } });
}

exports.revealCredential = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);
  const credential = await findCredential(app, req.params.cid);
  if (!credential || credential.status !== 'ACTIVE') return notFound(res);

  if (!(await auth.reauthenticate(req, req.body.password))) {
    auth.setFlash(res, 'error', 'Password salah. Kredensial tidak ditampilkan.');
    return res.redirect(`/admin/apps/${app.id}`);
  }

  await audit(req, { eventType: 'credential.revealed', outcome: 'INFO', applicationId: app.id, metadata: { clientId: credential.clientId } });
  await renderAppDetail(req, res, app, {
    revealed: { id: credential.id, clientId: credential.clientId, clientSecret: credentialService.reveal(credential) }
  });
};

exports.rotateCredential = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);
  const credential = await findCredential(app, req.params.cid);
  if (!credential || credential.status !== 'ACTIVE') return notFound(res);

  const { credential: fresh, clientSecret } = await credentialService.rotate(credential, {
    validDays: req.body.validDays, createdById: req.admin.id
  });
  await audit(req, {
    eventType: 'credential.rotated', outcome: 'SUCCESS', applicationId: app.id,
    metadata: { oldClientId: credential.clientId, newClientId: fresh.clientId }
  });
  res.locals.flash = { type: 'ok', message: 'Kredensial lama dicabut dan kredensial baru diterbitkan. Perbarui konfigurasi aplikasi.' };
  await renderAppDetail(req, res, app, { issued: { clientId: fresh.clientId, clientSecret } });
};

exports.revokeCredential = async (req, res) => {
  const app = await findApp(req, req.params.id);
  if (!app) return notFound(res);
  const credential = await findCredential(app, req.params.cid);
  if (!credential || credential.status !== 'ACTIVE') return notFound(res);

  await credentialService.revoke(credential.id, req.admin.id);
  await audit(req, { eventType: 'credential.revoked', outcome: 'SUCCESS', applicationId: app.id, metadata: { clientId: credential.clientId } });
  auth.setFlash(res, 'ok', `Kredensial ${credential.label} dicabut beserta seluruh access token-nya.`);
  res.redirect(`/admin/apps/${app.id}`);
};

// ===================== JEJAK AUDIT =====================

exports.auditLog = async (req, res) => {
  const page = h.toInt(req.query.page, 1, 1, 100000);
  const type = String(req.query.type || '');
  const outcome = String(req.query.outcome || '');
  const where = {};
  if (h.EVENT_LABELS[type]) where.eventType = type;
  if (h.OUTCOME[outcome]) where.outcome = outcome;
  if (req.admin.role === 'OPERATOR') {
    where.OR = [{ actorAdminId: req.admin.id }, { application: { ownerId: req.admin.id } }];
  }

  const [total, events] = await Promise.all([
    prisma.auditEvent.count({ where }),
    prisma.auditEvent.findMany({
      where,
      include: { actorAdmin: true, application: true },
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * PAGE_SIZE,
      take: PAGE_SIZE
    })
  ]);

  res.render('audit', {
    title: 'Jejak audit', nav: 'audit', events, total, page, type, outcome,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE))
  });
};

// ===================== PENGGUNA =====================

exports.listUsers = async (req, res) => {
  const users = await prisma.adminUser.findMany({
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { ownedApplications: { where: { deletedAt: null } } } } }
  });
  res.render('users', { title: 'Pengguna', nav: 'users', users, form: {} });
};

exports.createUser = async (req, res) => {
  const form = {
    name: String(req.body.name || '').trim().slice(0, 100),
    username: String(req.body.username || '').trim().toLowerCase().slice(0, 50),
    email: String(req.body.email || '').trim().slice(0, 100) || null,
    phone: String(req.body.phone || '').trim().slice(0, 30) || null,
    role: h.ROLES[req.body.role] ? req.body.role : 'OPERATOR'
  };
  const password = String(req.body.password || '');

  let error = null;
  if (!form.name || !/^[a-z0-9._-]{3,50}$/.test(form.username)) error = 'Nama wajib diisi; username 3–50 karakter (huruf kecil, angka, titik, minus, garis bawah).';
  else if (password.length < 10) error = 'Password minimal 10 karakter.';
  else if (await prisma.adminUser.findFirst({ where: { OR: [{ username: form.username }, ...(form.email ? [{ email: form.email }] : [])] } })) {
    error = 'Username atau email sudah dipakai.';
  }

  if (error) {
    res.locals.flash = { type: 'error', message: error };
    const users = await prisma.adminUser.findMany({
      orderBy: [{ status: 'asc' }, { name: 'asc' }],
      include: { _count: { select: { ownedApplications: { where: { deletedAt: null } } } } }
    });
    return res.status(400).render('users', { title: 'Pengguna', nav: 'users', users, form });
  }

  const user = await prisma.adminUser.create({ data: { ...form, passwordHash: await bcrypt.hash(password, 12) } });
  await audit(req, { eventType: 'user.created', outcome: 'SUCCESS', message: `Pengguna "${user.username}" (${form.role}) ditambahkan` });
  auth.setFlash(res, 'ok', `Pengguna ${user.username} ditambahkan.`);
  res.redirect('/admin/users');
};

exports.updateUser = async (req, res) => {
  const id = parseInt(req.params.id, 10);
  const user = await prisma.adminUser.findUnique({ where: { id } });
  if (!user) return notFound(res);
  if (user.id === req.admin.id) {
    auth.setFlash(res, 'error', 'Ubah akun Anda sendiri lewat menu Profil.');
    return res.redirect('/admin/users');
  }

  const data = {};
  if (h.ROLES[req.body.role]) data.role = req.body.role;
  if (['ACTIVE', 'INACTIVE'].includes(req.body.status)) data.status = req.body.status;
  await prisma.adminUser.update({ where: { id }, data });
  if (data.status === 'INACTIVE') {
    await prisma.adminSession.updateMany({ where: { adminUserId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  }
  await audit(req, { eventType: 'user.updated', outcome: 'SUCCESS', message: `Pengguna "${user.username}" diubah`, metadata: data });
  auth.setFlash(res, 'ok', `Pengguna ${user.username} diperbarui.`);
  res.redirect('/admin/users');
};

// ===================== PROFIL =====================

exports.guidePage = (req, res) => {
  const ttl = Math.min(Math.max(parseInt(process.env.APP_TOKEN_TTL_SECONDS, 10) || 900, 60), 3600);
  res.render('guide', {
    title: 'Panduan integrasi',
    nav: 'guide',
    baseUrl: `${req.protocol}://${req.get('host')}`,
    tokenTtl: ttl,
    scopeGroups: SCOPE_GROUPS
  });
};

exports.profilePage = (req, res) => {
  res.render('profile', { title: 'Profil saya', nav: 'profile' });
};

exports.changePassword = async (req, res) => {
  const current = String(req.body.currentPassword || '');
  const next = String(req.body.newPassword || '');
  const confirm = String(req.body.confirmPassword || '');

  let error = null;
  if (!(await bcrypt.compare(current, req.admin.passwordHash))) error = 'Password saat ini salah.';
  else if (next.length < 10) error = 'Password baru minimal 10 karakter.';
  else if (next !== confirm) error = 'Konfirmasi password baru tidak sama.';

  if (error) {
    auth.setFlash(res, 'error', error);
    return res.redirect('/admin/profile');
  }

  await prisma.adminUser.update({ where: { id: req.admin.id }, data: { passwordHash: await bcrypt.hash(next, 12) } });
  // Cabut sesi lain milik akun ini
  await prisma.adminSession.updateMany({
    where: { adminUserId: req.admin.id, revokedAt: null, NOT: { id: req.adminSession.id } },
    data: { revokedAt: new Date() }
  });
  await audit(req, { eventType: 'admin.password_changed', outcome: 'SUCCESS' });
  auth.setFlash(res, 'ok', 'Password berhasil diubah. Sesi di perangkat lain telah dikeluarkan.');
  res.redirect('/admin/profile');
};
