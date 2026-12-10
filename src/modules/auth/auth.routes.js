const express = require('express');
const router = express.Router();
const authCtrl = require('./auth.controller');
const authMiddleware = require('../../middlewares/authMiddleware');

// Registrasi publik ditutup: aplikasi kini didaftarkan lewat dashboard /admin.
// Bisa dibuka sementara dengan LEGACY_REGISTER_ENABLED=true.
router.post('/register', (req, res, next) => {
  if (process.env.LEGACY_REGISTER_ENABLED === 'true') return authCtrl.register(req, res, next);
  return res.status(410).json({
    success: false,
    message: 'Registrasi mandiri sudah ditutup. Ajukan aplikasi lewat operator OPD atau admin gateway di dashboard /admin untuk mendapatkan Client ID/Secret.'
  });
});

// Public Auth Endpoints (legacy)
router.post('/login', authCtrl.login);
router.post('/refresh', authCtrl.refresh);
router.post('/logout', authCtrl.logout);

// Protected Auth Endpoints
router.get('/me', authMiddleware, authCtrl.getProfile);
router.get('/logs', authMiddleware, authCtrl.getLogs);

module.exports = router;
