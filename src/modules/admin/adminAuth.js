const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const prisma = require('../../helpers/prisma');
const secretCrypto = require('../../helpers/secretCrypto');
const auditService = require('../../services/auditService');

const SESSION_COOKIE = 'admin_session';
const CSRF_COOKIE = 'admin_csrf';
const FLASH_COOKIE = 'admin_flash';
const SESSION_HOURS = Math.max(parseInt(process.env.ADMIN_SESSION_HOURS, 10) || 8, 1);
const REAUTH_WINDOW_MS = 5 * 60 * 1000;

const secureCookie = process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE === 'true';
const baseCookie = { httpOnly: true, sameSite: 'strict', secure: secureCookie, path: '/admin' };

// ---------- Pembatas percobaan login (in-memory, per IP + username) ----------
const loginAttempts = new Map();
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

function attemptKey(req, username) {
  return `${auditService.clientIp(req)}|${String(username).toLowerCase()}`;
}

function isLocked(key) {
  const entry = loginAttempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.first > LOCK_MS) {
    loginAttempts.delete(key);
    return false;
  }
  return entry.count >= MAX_ATTEMPTS;
}

function registerFailure(key) {
  const entry = loginAttempts.get(key);
  if (!entry || Date.now() - entry.first > LOCK_MS) {
    loginAttempts.set(key, { count: 1, first: Date.now() });
  } else {
    entry.count += 1;
  }
}

// ---------- Flash message ----------
function setFlash(res, type, message) {
  res.cookie(FLASH_COOKIE, JSON.stringify({ type, message }), { ...baseCookie, maxAge: 60 * 1000 });
}

function flashMiddleware(req, res, next) {
  res.locals.flash = null;
  const raw = req.cookies?.[FLASH_COOKIE];
  if (raw) {
    try {
      res.locals.flash = JSON.parse(raw);
    } catch (e) { /* abaikan flash rusak */ }
    res.clearCookie(FLASH_COOKIE, baseCookie);
  }
  next();
}

// ---------- CSRF (double-submit cookie) ----------
function csrfMiddleware(req, res, next) {
  let token = req.cookies?.[CSRF_COOKIE];
  if (!token || token.length < 32) {
    token = crypto.randomBytes(24).toString('hex');
    res.cookie(CSRF_COOKIE, token, baseCookie);
  }
  res.locals.csrfToken = token;

  if (req.method === 'POST') {
    const sent = req.body?._csrf;
    if (!sent || !secretCrypto.safeEqual(sent, token)) {
      return res.status(403).render('error', {
        title: 'Permintaan ditolak',
        message: 'Token formulir tidak valid atau kedaluwarsa. Muat ulang halaman lalu coba lagi.'
      });
    }
  }
  next();
}

// ---------- Sesi ----------
async function loadSession(req, res, next) {
  res.locals.admin = null;
  const raw = req.cookies?.[SESSION_COOKIE];
  if (!raw) return next();

  const session = await prisma.adminSession.findUnique({
    where: { tokenHash: secretCrypto.sha256(raw) },
    include: { adminUser: true }
  });

  if (!session || session.revokedAt || session.expiresAt < new Date() || session.adminUser.status !== 'ACTIVE') {
    res.clearCookie(SESSION_COOKIE, baseCookie);
    return next();
  }

  req.adminSession = session;
  req.admin = session.adminUser;
  res.locals.admin = session.adminUser;
  next();
}

async function createSession(req, res, adminUser) {
  const raw = secretCrypto.randomToken('', 32);
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000);
  await prisma.adminSession.create({
    data: {
      tokenHash: secretCrypto.sha256(raw),
      adminUserId: adminUser.id,
      ip: auditService.clientIp(req),
      userAgent: req.headers['user-agent'] || null,
      expiresAt
    }
  });
  res.cookie(SESSION_COOKIE, raw, { ...baseCookie, expires: expiresAt });
}

async function destroySession(req, res) {
  if (req.adminSession) {
    await prisma.adminSession.update({
      where: { id: req.adminSession.id },
      data: { revokedAt: new Date() }
    });
  }
  res.clearCookie(SESSION_COOKIE, baseCookie);
}

function requireLogin(req, res, next) {
  if (!req.admin) {
    setFlash(res, 'info', 'Silakan login untuk melanjutkan.');
    return res.redirect('/admin/login');
  }
  next();
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.admin || !roles.includes(req.admin.role)) {
      return res.status(403).render('error', {
        title: 'Akses ditolak',
        message: 'Peran akun Anda tidak memiliki izin untuk tindakan ini.'
      });
    }
    next();
  };
}

/** Konfirmasi ulang password untuk aksi sensitif (melihat secret, dll) */
async function reauthenticate(req, password) {
  if (!password || !(await bcrypt.compare(password, req.admin.passwordHash))) {
    await auditService.record({
      eventType: 'session.reauthenticated', outcome: 'FAILURE', actorType: 'ADMIN',
      actorAdminId: req.admin.id, message: 'Konfirmasi password gagal', req
    });
    return false;
  }
  const recent = req.adminSession.reauthenticatedAt &&
    Date.now() - req.adminSession.reauthenticatedAt.getTime() < REAUTH_WINDOW_MS;
  if (!recent) {
    await prisma.adminSession.update({
      where: { id: req.adminSession.id },
      data: { reauthenticatedAt: new Date() }
    });
    await auditService.record({
      eventType: 'session.reauthenticated', outcome: 'SUCCESS', actorType: 'ADMIN',
      actorAdminId: req.admin.id, req
    });
  }
  return true;
}

module.exports = {
  flashMiddleware,
  csrfMiddleware,
  loadSession,
  createSession,
  destroySession,
  requireLogin,
  requireRole,
  reauthenticate,
  setFlash,
  attemptKey,
  isLocked,
  registerFailure,
  loginAttempts
};
