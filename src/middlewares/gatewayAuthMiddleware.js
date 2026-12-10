const prisma = require('../helpers/prisma');
const appTokenService = require('../services/appTokenService');
const accessPolicy = require('../services/accessPolicy');
const securityAudit = require('../services/securityAudit');
const { requiredScope } = require('../config/scopes');
const legacyAuthMiddleware = require('./authMiddleware');

/**
 * Pelindung seluruh endpoint SIASN di gateway.
 *
 * 1. Authorization: Bearer sga_...  → aplikasi terdaftar (OAuth2 client credentials):
 *    token valid → IP/Origin → rate limit & kuota → scope sesuai modul & method.
 * 2. Selain itu → jalur legacy (x-api-key / JWT cookie dari Checkpoint 7), selama
 *    LEGACY_AUTH_ENABLED tidak bernilai "false". Respons legacy diberi header Deprecation.
 */

const legacyEnabled = () => process.env.LEGACY_AUTH_ENABLED !== 'false';

function deny(res, status, error, message, headers = {}) {
  res.set(headers);
  return res.status(status).json({ success: false, error, message });
}

async function gatewayAuthMiddleware(req, res, next) {
  const header = req.headers.authorization || '';
  const bearer = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, '').trim() : null;

  if (!appTokenService.looksLikeAppToken(bearer)) {
    if (!legacyEnabled()) {
      return deny(res, 401, 'invalid_token',
        'Gunakan access token aplikasi: minta token di POST /oauth/token dengan Client ID/Secret dari admin gateway, lalu kirim Authorization: Bearer <access_token>.',
        { 'WWW-Authenticate': 'Bearer realm="siasn-gateway"' });
    }
    res.set('Deprecation', 'true');
    res.set('X-Gateway-Notice', 'Metode autentikasi lama (x-api-key/JWT) akan dihentikan. Minta kredensial aplikasi ke admin gateway.');
    return legacyAuthMiddleware(req, res, next);
  }

  const result = await appTokenService.validate(bearer);
  if (result.error) {
    return deny(res, 401, 'invalid_token', result.error, {
      'WWW-Authenticate': `Bearer realm="siasn-gateway", error="invalid_token"`
    });
  }

  const { token, application, credential } = result;
  req.application = application; // dipakai auditLogMiddleware → api_access_logs.applicationId

  const networkError = accessPolicy.checkNetwork(application, req);
  if (networkError) {
    securityAudit.denied({ applicationId: application.id, reason: networkError, status: 403, req });
    return deny(res, 403, 'access_denied', networkError);
  }

  const scope = requiredScope(req.method, req.originalUrl);
  const tokenScopes = Array.isArray(token.scopes) ? token.scopes : [];
  if (!scope) {
    securityAudit.denied({ applicationId: application.id, reason: 'Endpoint di luar daftar izin', status: 403, req });
    return deny(res, 403, 'insufficient_scope',
      `Endpoint ${req.method} ${req.path} tidak termasuk izin API mana pun untuk aplikasi.`);
  }
  if (!tokenScopes.includes(scope)) {
    securityAudit.denied({ applicationId: application.id, reason: `Scope ${scope} tidak dimiliki`, status: 403, req });
    return deny(res, 403, 'insufficient_scope', `Access token tidak memiliki izin "${scope}".`, {
      'WWW-Authenticate': `Bearer realm="siasn-gateway", error="insufficient_scope", scope="${scope}"`
    });
  }

  const slot = await accessPolicy.acquire(application, prisma);
  if (!slot.ok) {
    securityAudit.denied({ applicationId: application.id, reason: slot.reason, status: 429, req });
    return deny(res, 429, 'rate_limited', `${slot.reason}. Coba lagi dalam ${slot.retryAfter} detik.`, {
      'Retry-After': String(slot.retryAfter)
    });
  }
  res.once('finish', slot.release);
  res.once('close', slot.release);

  req.appCredential = credential;
  appTokenService.touchCredential(credential.id);
  next();
}

module.exports = gatewayAuthMiddleware;
