const prisma = require('../../helpers/prisma');
const secretCrypto = require('../../helpers/secretCrypto');
const appTokenService = require('../../services/appTokenService');
const accessPolicy = require('../../services/accessPolicy');
const auditService = require('../../services/auditService');
const securityAudit = require('../../services/securityAudit');
const { isValidScope } = require('../../config/scopes');

// Pembatas percobaan kredensial salah per IP (anti brute force)
const failures = new Map();
const MAX_FAILURES = 20;
const FAILURE_WINDOW_MS = 15 * 60 * 1000;

function tooManyFailures(ip) {
  const entry = failures.get(ip);
  if (!entry || Date.now() - entry.first > FAILURE_WINDOW_MS) return false;
  return entry.count >= MAX_FAILURES;
}

function recordFailure(ip) {
  const entry = failures.get(ip);
  if (!entry || Date.now() - entry.first > FAILURE_WINDOW_MS) failures.set(ip, { count: 1, first: Date.now() });
  else entry.count += 1;
  if (failures.size > 10000) failures.clear();
}

function oauthError(res, status, error, description, extraHeaders = {}) {
  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache', ...extraHeaders });
  return res.status(status).json({ error, error_description: description });
}

/** Ambil client_id & client_secret dari header Basic atau body */
function readClientCredentials(req) {
  const header = req.headers.authorization || '';
  if (/^basic\s+/i.test(header)) {
    try {
      const decoded = Buffer.from(header.replace(/^basic\s+/i, ''), 'base64').toString('utf8');
      const idx = decoded.indexOf(':');
      if (idx > 0) {
        return {
          method: 'basic',
          clientId: decodeURIComponent(decoded.slice(0, idx)),
          clientSecret: decodeURIComponent(decoded.slice(idx + 1))
        };
      }
    } catch (e) { /* jatuh ke error di bawah */ }
    return { method: 'basic', clientId: null, clientSecret: null };
  }
  return {
    method: 'body',
    clientId: typeof req.body?.client_id === 'string' ? req.body.client_id : null,
    clientSecret: typeof req.body?.client_secret === 'string' ? req.body.client_secret : null
  };
}

/**
 * POST /oauth/token
 * grant_type=client_credentials, autentikasi klien via Basic atau client_id/client_secret di body.
 * scope opsional (dipisah spasi); jika tidak dikirim, seluruh scope kredensial dipakai.
 */
exports.token = async (req, res) => {
  const ip = req.ip;
  const basicChallenge = { 'WWW-Authenticate': 'Basic realm="siasn-gateway"' };

  if (tooManyFailures(ip)) {
    securityAudit.denied({ eventType: 'oauth.token_denied', reason: 'Terlalu banyak kredensial salah dari IP ini', status: 429, req });
    return oauthError(res, 429, 'slow_down', 'Terlalu banyak percobaan kredensial yang salah. Coba lagi nanti.', { 'Retry-After': '900' });
  }

  if (req.body?.grant_type !== 'client_credentials') {
    return oauthError(res, 400, 'unsupported_grant_type', 'Gunakan grant_type=client_credentials (application/x-www-form-urlencoded).');
  }

  const { method, clientId, clientSecret } = readClientCredentials(req);
  if (!clientId || !clientSecret) {
    return oauthError(res, 401, 'invalid_client', 'Kirim client_id dan client_secret lewat header Authorization: Basic atau body.', basicChallenge);
  }

  const credential = await prisma.credential.findUnique({
    where: { clientId },
    include: { application: true }
  });

  const secretOk = credential && secretCrypto.safeEqual(secretCrypto.sha256(clientSecret), credential.secretHash);
  if (!secretOk) {
    recordFailure(ip);
    securityAudit.denied({
      eventType: 'oauth.token_denied', applicationId: credential?.applicationId || null,
      reason: 'Client ID atau Client Secret salah', status: 401, req
    });
    return oauthError(res, 401, 'invalid_client', 'Client ID atau Client Secret salah.', method === 'basic' ? basicChallenge : {});
  }

  const app = credential.application;
  const now = new Date();
  let inactiveReason = null;
  if (credential.status !== 'ACTIVE') inactiveReason = 'Kredensial sudah dicabut';
  else if (credential.expiresAt <= now) inactiveReason = 'Kredensial sudah kedaluwarsa';
  else if (app.deletedAt || app.status !== 'ACTIVE') inactiveReason = 'Aplikasi tidak aktif';
  if (inactiveReason) {
    securityAudit.denied({ eventType: 'oauth.token_denied', applicationId: app.id, reason: inactiveReason, status: 401, req });
    return oauthError(res, 401, 'invalid_client', `${inactiveReason}. Hubungi admin gateway.`);
  }

  const networkError = accessPolicy.checkNetwork(app, req);
  if (networkError) {
    securityAudit.denied({ eventType: 'oauth.token_denied', applicationId: app.id, reason: networkError, status: 403, req });
    return oauthError(res, 403, 'access_denied', networkError);
  }

  // Scope yang diminta harus subset dari scope kredensial
  const granted = Array.isArray(credential.scopes) ? credential.scopes : [];
  let scopes = granted;
  if (req.body.scope !== undefined) {
    const requested = [...new Set(String(req.body.scope).split(/\s+/).filter(Boolean))];
    const invalid = requested.filter(s => !isValidScope(s) || !granted.includes(s));
    if (requested.length === 0 || invalid.length) {
      return oauthError(res, 400, 'invalid_scope',
        requested.length === 0
          ? 'Parameter scope tidak boleh kosong. Hapus parameter scope untuk memakai seluruh izin kredensial.'
          : `Scope tidak diizinkan untuk kredensial ini: ${invalid.join(' ')}`);
    }
    scopes = requested;
  }

  const { accessToken, expiresIn } = await appTokenService.issue({ credential, scopes, ip });
  appTokenService.touchCredential(credential.id);
  req.application = app; // dicatat di api_access_logs

  await auditService.record({
    eventType: 'oauth.token_issued', outcome: 'SUCCESS', actorType: 'APPLICATION', applicationId: app.id,
    message: `Token untuk kredensial "${credential.label}"`,
    metadata: { clientId: credential.clientId, scopes, expiresIn }, req
  });

  res.set({ 'Cache-Control': 'no-store', Pragma: 'no-cache' });
  res.json({ access_token: accessToken, token_type: 'Bearer', expires_in: expiresIn, scope: scopes.join(' ') });
};

/** GET /oauth/me — menguji token & melihat identitas aplikasi (tidak memakai kuota) */
exports.me = async (req, res) => {
  const header = req.headers.authorization || '';
  const raw = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : null;
  const result = await appTokenService.validate(raw);
  if (result.error) {
    res.set('WWW-Authenticate', `Bearer realm="siasn-gateway", error="invalid_token", error_description="${result.error}"`);
    return res.status(401).json({ success: false, error: 'invalid_token', message: result.error });
  }

  const { token, application, credential } = result;
  const networkError = accessPolicy.checkNetwork(application, req);
  if (networkError) {
    return res.status(403).json({ success: false, error: 'access_denied', message: networkError });
  }
  req.application = application;

  res.json({
    success: true,
    application: { id: application.id, name: application.name, institution: application.institution },
    credential: { label: credential.label, clientId: credential.clientId, expiresAt: credential.expiresAt },
    token: { scopes: token.scopes, expiresAt: token.expiresAt },
    limits: {
      requestsPerMinute: application.rateLimitPerMinute,
      requestsPerDay: application.quotaPerDay,
      maxConcurrent: application.maxConcurrent
    }
  });
};
