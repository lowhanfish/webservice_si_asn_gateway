const express = require('express');
const router = express.Router();
const oauthCtrl = require('./oauth.controller');

// OAuth2 client credentials untuk aplikasi terdaftar (dikelola di dashboard /admin)
router.post('/token', oauthCtrl.token);
router.get('/me', oauthCtrl.me);

module.exports = router;
