const path = require('path');
const express = require('express');
const auth = require('./adminAuth');
const ctrl = require('./admin.controller');
const h = require('./admin.helpers');

/**
 * Dashboard admin (server-rendered EJS), di-mount pada /admin.
 * Dibuat sebagai sub-app agar pengaturan view engine tidak memengaruhi gateway API.
 */
const admin = express();
admin.set('views', path.join(__dirname, 'views'));
admin.set('view engine', 'ejs');
admin.disable('x-powered-by');

// Helper yang tersedia di semua template
admin.locals.h = h;
admin.locals.brand = process.env.ADMIN_BRAND_NAME || 'SIASN Gateway';
admin.locals.org = process.env.ADMIN_ORG_NAME || 'Kabupaten Konawe Selatan';
// Versi aset untuk membatalkan cache browser setiap kali server dijalankan ulang
admin.locals.v = Date.now().toString(36);

admin.use('/assets', express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));

admin.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; form-action 'self'; frame-ancestors 'none'");
  res.locals.nav = '';
  next();
});

admin.use(auth.flashMiddleware);
admin.use(auth.loadSession);
admin.use(auth.csrfMiddleware);

const ADMIN = auth.requireRole('ADMIN');
const MANAGE = auth.requireRole('ADMIN', 'OPERATOR');

// Login (publik)
admin.get('/login', ctrl.loginPage);
admin.post('/login', ctrl.login);

// Semua halaman di bawah ini wajib login
admin.use(auth.requireLogin);
admin.post('/logout', ctrl.logout);

admin.get('/', ctrl.dashboard);

admin.get('/apps', ctrl.listApps);
admin.get('/apps/new', MANAGE, ctrl.newAppPage);
admin.post('/apps', MANAGE, ctrl.createApp);
admin.get('/apps/:id', ctrl.appDetail);
admin.post('/apps/:id', ADMIN, ctrl.updateApp);
admin.post('/apps/:id/review', ADMIN, ctrl.reviewApp);
admin.post('/apps/:id/delete', ADMIN, ctrl.deleteApp);
admin.post('/apps/:id/credentials', ADMIN, ctrl.issueCredential);
admin.post('/apps/:id/credentials/:cid/reveal', MANAGE, ctrl.revealCredential);
admin.post('/apps/:id/credentials/:cid/rotate', ADMIN, ctrl.rotateCredential);
admin.post('/apps/:id/credentials/:cid/revoke', ADMIN, ctrl.revokeCredential);

admin.get('/audit', ctrl.auditLog);
admin.get('/guide', ctrl.guidePage);

admin.get('/users', ADMIN, ctrl.listUsers);
admin.post('/users', ADMIN, ctrl.createUser);
admin.post('/users/:id', ADMIN, ctrl.updateUser);

admin.get('/profile', ctrl.profilePage);
admin.post('/profile/password', ctrl.changePassword);

admin.use((req, res) => {
  res.status(404).render('error', { title: 'Tidak ditemukan', message: 'Halaman tidak ditemukan.' });
});

// eslint-disable-next-line no-unused-vars
admin.use((err, req, res, next) => {
  console.error('[ADMIN ERROR]', err);
  res.status(500).render('error', { title: 'Terjadi kesalahan', message: 'Terjadi kesalahan pada server. Coba lagi beberapa saat lagi.' });
});

module.exports = admin;
