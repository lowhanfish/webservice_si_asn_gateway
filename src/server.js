require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const cookieParser = require('cookie-parser');
const swaggerUi = require('swagger-ui-express');
const config = require('./config/bkn.config');
const tokenService = require('./services/tokenService');
const apiRoutes = require('./routes');
const authRoutes = require('./modules/auth/auth.routes');
const adminDashboard = require('./modules/admin/admin.routes');
const gatewayAuthMiddleware = require('./middlewares/gatewayAuthMiddleware');
const oauthRoutes = require('./modules/oauth/oauth.routes');
const auditLogMiddleware = require('./middlewares/auditLogMiddleware');
const swaggerDocument = require('./docs/swagger.json');

const app = express();

// IP klien (req.ip) hanya membaca X-Forwarded-For dari proxy tepercaya.
// Default 'loopback': cocok untuk reverse proxy (nginx) di server yang sama.
// Contoh lain: TRUST_PROXY=false, TRUST_PROXY=1, TRUST_PROXY=10.0.0.0/8
const trustProxy = process.env.TRUST_PROXY ?? 'loopback';
app.set('trust proxy', trustProxy === 'false' ? false : /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy);

// Middleware Global
app.use(cors({
  origin: true, // Mengizinkan domain pemanggil dinamis
  credentials: true // Mengizinkan pengiriman HttpOnly Cookie antar domain/port
}));
app.use(morgan('dev'));
app.use(cookieParser());

// Body Parser untuk JSON & URL-Encoded (multipart dilewatkan langsung sebagai stream)
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

// Middleware Audit Trail / History Logging ke Database MySQL
app.use(auditLogMiddleware);

// Health Check Gateway
app.get('/health', async (req, res) => {
  try {
    const wso2 = await tokenService.getWso2Token();
    const auth = await tokenService.getAuthToken();
    res.json({
      status: 'online',
      gateway: 'Webservice SI-ASN Gateway BKN',
      timestamp: new Date().toISOString(),
      tokens: {
        wso2: wso2 ? 'OK' : 'Error',
        auth: auth ? 'OK' : 'Error'
      },
      docs: '/api-docs'
    });
  } catch (err) {
    res.status(500).json({
      status: 'error',
      message: err.message
    });
  }
});

// Root Gateway Info
app.get('/', (req, res) => {
  // Browser (Accept: text/html) diarahkan ke dashboard; klien API tetap mendapat info JSON
  if (req.accepts(['json', 'html']) === 'html') {
    return res.redirect('/admin/');
  }
  res.json({
    name: 'Webservice SI-ASN Gateway',
    version: '1.0.0',
    documentation: '/api-docs',
    health: '/health',
    dashboard: '/admin',
    oauth: {
      token: 'POST /oauth/token',
      me: 'GET /oauth/me'
    },
    auth: {
      login: 'POST /auth/login',
      refresh: 'POST /auth/refresh',
      logout: 'POST /auth/logout',
      profile: 'GET /auth/me',
      logs: 'GET /auth/logs'
    }
  });
});

// Favicon untuk browser (agar tidak tertolak auth gateway dan mengotori log)
app.get('/favicon.ico', (req, res) => res.redirect(301, '/admin/assets/favicon.png'));

// Swagger UI Documentation
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument, {
  customSiteTitle: 'API Docs · SIASN Gateway',
  customfavIcon: '/admin/assets/favicon.png',
  swaggerOptions: {
    persistAuthorization: true, // token tetap terpasang saat halaman di-refresh
    displayRequestDuration: true,
    docExpansion: 'none',
    filter: true
  }
}));
app.use('/docs', (req, res) => res.redirect('/api-docs'));

// Dashboard Admin (registrasi aplikasi, kredensial, jejak audit)
app.use('/admin', adminDashboard);

// OAuth2 client credentials untuk aplikasi terdaftar
app.use('/oauth', oauthRoutes);

// Modul Autentikasi Pengguna Gateway (legacy)
app.use('/auth', authRoutes);

// Pendaftaran Modular Routes BKN
// Dilindungi gatewayAuthMiddleware: access token aplikasi (Bearer sga_...) atau jalur legacy (x-api-key / JWT)
// Mendukung pemanggilan via:
// 1. /apisiasn/1.0/... (URL standar BKN)
// 2. /api/... (Shorthand)
// 3. /... (Langsung dari root, misal /pns/data-utama/...)
app.use('/apisiasn/1.0', gatewayAuthMiddleware, apiRoutes);
app.use('/api', gatewayAuthMiddleware, apiRoutes);
app.use('/', gatewayAuthMiddleware, apiRoutes);

// Global Error Handler
app.use((err, req, res, next) => {
  console.error('[SERVER ERROR]', err);
  if (!res.headersSent) {
    res.status(500).json({
      success: false,
      message: err.message || 'Terjadi kesalahan internal pada gateway'
    });
  }
});

// Start Server
if (require.main === module) {
  app.listen(config.port, () => {
    console.log(`==================================================`);
    console.log(`🚀 Webservice SI-ASN Gateway running on port ${config.port}`);
    console.log(`📖 Swagger Documentation: http://localhost:${config.port}/api-docs`);
    console.log(`🩺 Health Check:         http://localhost:${config.port}/health`);
    console.log(`🔐 Auth Endpoints:       http://localhost:${config.port}/auth/login`);
    console.log(`🖥️  Dashboard Admin:      http://localhost:${config.port}/admin`);
    console.log(`🎯 Base Proxy:           http://localhost:${config.port}/apisiasn/1.0/`);
    console.log(`==================================================`);
  });
}

module.exports = app;
