# CHECKPOINT PENGEMBANGAN: WEBSERVICE SI-ASN GATEWAY

Dokumen ini mencatat status, arsitektur, dan checkpoint pengembangan proyek `webservice_si_asn_gateway`. File ini berfungsi sebagai panduan kesinambungan antar sesi kerja.

---

## 1. Ringkasan Proyek
- **Nama Proyek:** `webservice_si_asn_gateway`
- **Fungsi Utama:** Sebagai Smart Reverse Proxy / API Gateway perantara antara aplikasi internal daerah (SIMPEG, Absensi, E-Kinerja, dsb.) dengan Web Service SIASN BKN (`apimws.bkn.go.id`).
- **Latar Belakang:** API SIASN BKN hanya dapat diakses oleh IP Publik yang telah di-whitelist oleh BKN. Gateway ini dipasang pada server ter-whitelist untuk melayani request dari aplikasi daerah dan otomatis mengurus otentikasi dual-token BKN.
- **Fitur Dokumentasi:** Dilengkapi dengan Swagger UI interaktif (`/api-docs`) agar developer aplikasi pengonsumsi mengetahui method, path, parameter, dan body yang dibutuhkan untuk bertukar data tanpa pusing urusan otentikasi BKN.

---

## 2. Arsitektur Otentikasi BKN
1. **Header `Authorization: Bearer <token_wso2>`**:
   - Dikelola otomatis oleh Gateway via OAuth2 Client Credentials (`BKN_CONSUMER_KEY` & `BKN_CONSUMER_SECRET`).
   - Memiliki token cache dan auto-refresh sebelum masa aktif habis.
2. **Header `Auth: Bearer <token_sso>`**:
   - Diambil dari environment variable `TOKEN_AUTHx` di `.env`.

---

## 3. Roadmap Checkpoint

- [x] **Checkpoint 1: Setup & Fondasi**
  - Konfigurasi `.env` dan `.env.example`
  - Pembuatan file panduan kesinambungan `CHECKPOINT.md`
  - Inisialisasi `package.json` dan instalasi dependensi (Express, Axios, Swagger-UI-Express, Dotenv, Cors, Form-data)
  - Commit & Push ke Git

- [x] **Checkpoint 2: Token Management Service**
  - Implementasi service cerdas untuk auto-fetch & in-memory cache token WSO2
  - Pembaca token SSO dari `.env` (`TOKEN_AUTHx`)
  - Pengujian berhasil mengambil kedua token BKN
  - Commit & Push ke Git

- [x] **Checkpoint 3: Core Gateway & Transparent Reverse Proxy**
  - Middleware proxy dinamis untuk meneruskan semua HTTP Method (`GET`, `POST`, `DELETE`, `PUT`) ke BKN
  - Penanganan file upload (`multipart/form-data`) dan streaming download dokumen
  - Auto-retry 1x dan auto-refresh token jika BKN merespon 401
  - Pengujian live proxy berhasil mengambil data dari BKN dengan status 200 OK
  - Commit & Push ke Git

- [x] **Checkpoint 4: Swagger / OpenAPI 3.0 Documentation**
  - Dokumentasi OpenAPI lengkap berdasarkan spesifikasi BKN (20 Modul, 91 Endpoint)
  - Integrasi Swagger UI interaktif pada endpoint `/api-docs` (dan redirect dari `/docs`)
  - Commit & Push ke Git

- [x] **Checkpoint 5: Verifikasi & Finalisasi**
  - Pengujian server lokal dan verifikasi tampilan Swagger UI (Status 200 OK)
  - Pembuatan README.md lengkap dengan panduan instalasi dan penggunaan
  - Commit & Push akhir ke repository Git

- [x] **Checkpoint 6: Refactoring Arsitektur Modular ala NestJS (Feature-Based Modules)**
  - Pemisahan kode menjadi feature modules mandiri di `src/modules/<feature>/` (pns, jabatan, skp, angkakredit, cpns, diklat, hukdis, kgb, keluarga, kompetensi, penghargaan, sertifikasi, tubel, talenta, nonasn, referensi, dokumen, dashboard)
  - Masing-masing modul memiliki `controller` dan `routes` tersendiri
  - Pembuatan helper terpusat `src/helpers/bknClient.js` untuk request ke BKN (auto-inject token & streaming)
  - Pembuatan router aggregator di `src/routes/index.js`
  - Struktur kode rapi, manusiawi, mudah dipelihara, dan skalabel
  - Commit & Push ke Git

- [x] **Checkpoint 7: Keamanan Gateway (MySQL Prisma, HttpOnly Cookie Auth, & Audit Trail Log)**
  - Konfigurasi Prisma ORM dengan database MySQL `simpeg_gateway`
  - Model `User` (menyimpan info pemohon, nama aplikasi, dan `purpose` / keperluan integrasi)
  - Model `RefreshToken` dan `ApiAccessLog` untuk pelacakan riwayat akses
  - Modul otentikasi lengkap: `POST /auth/register`, `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me`, `GET /auth/logs`
  - Penyimpanan JWT Token menggunakan `HttpOnly Cookie` yang aman dari XSS
  - Middleware `auditLogMiddleware` untuk mencatat endpoint, method, domain/origin pemanggil, IP, status code, dan waktu eksekusi
  - Middleware `authMiddleware` untuk memproteksi seluruh endpoint gateway BKN
  - Swagger UI diperbarui dengan 100 endpoint lengkap
  - Commit & Push ke Git

- [x] **Checkpoint 8: Seeding Akun Master Admin & Dokumentasi Lengkap**
  - Pembuatan script database seed `prisma/seed.js` untuk akun master admin (kredensial tidak lagi dicatat di dokumen; akun ini dihapus pada 2026-12-10, diganti admin dashboard yang dibuat lewat `SEED_ADMIN_*`)
  - Konfigurasi `package.json` dengan script `npm run seed`
  - Pembaruan `README.md` dengan panduan instalasi Prisma, seeding akun admin, dan contoh login
  - Commit & Push ke Git

- [x] **Checkpoint 9: Fondasi Data Registrasi Aplikasi (meniru konsep eSign Konsel)**
  - Keputusan desain: dashboard server-rendered di Express, peran Admin + Operator OPD (+ Auditor), scope per modul baca/tulis, klien lama (`x-api-key`/JWT cookie) didukung sementara sebagai *legacy*
  - Model Prisma baru: `AdminUser`, `AdminSession`, `Application`, `Credential`, `AccessToken`, `AuditEvent`; `ApiAccessLog` ditambah `applicationId` + index
  - Model lama `User`, `RefreshToken`, `ApiAccessLog` tetap ada (tidak ada data yang dihapus)
  - `src/config/scopes.js`: 19 modul → 34 scope (`pns:read`, `jabatan:write`, …) + `requiredScope(method, path)`
  - `src/services/auditService.js`: pencatat kejadian audit (`admin.login`, `credential.revealed`, …)
  - `prisma/seed.js`: membuat akun admin dashboard dari `SEED_ADMIN_*` di `.env` (password acak jika kosong)
  - `npx prisma db push` ke `simpeg_gateway` & `npm run seed` berhasil (admin dashboard `admin` dibuat)

- [x] **Checkpoint 11 (didahulukan): Dashboard Admin** — `/admin`, server-rendered EJS
  - Login dashboard (sesi HttpOnly cookie + hash di `admin_sessions`, CSRF double-submit, kunci 15 menit setelah 5x gagal), logout
  - Ringkasan: aplikasi aktif, menunggu persetujuan, total permintaan, gagal 7 hari, grafik 7 hari (WITA), kredensial mendekati kedaluwarsa, akses terbaru
  - Aplikasi: daftar + filter, daftarkan/ajukan (operator → PENDING), setujui/tolak, pengaturan (IP/CIDR, Origin, rate limit, kuota, proses bersamaan, status, operator pemilik), hapus (soft delete + cabut semua kredensial)
  - Kredensial: terbitkan (label, scope, masa berlaku), Lihat/Salin dengan konfirmasi password, ganti (rotasi), cabut
  - Jejak audit (filter jenis & hasil), Pengguna (Admin/Operator/Auditor), Profil (ganti password)
  - Secret dienkripsi AES-256-GCM dengan `CREDENTIAL_ENCRYPTION_KEY` (.env)

- [x] **Checkpoint 10: Akses API Aplikasi (OAuth2 Client Credentials)**
  - `POST /oauth/token` (Basic atau body, `grant_type=client_credentials`, scope opsional subset) → access token `sga_…` maks. 900 detik, disimpan sebagai hash
  - `GET /oauth/me` untuk uji token & identitas aplikasi
  - `gatewayAuthMiddleware`: validasi token → IP/CIDR & Origin → scope per modul/method (`requiredScope`) → rate limit/menit, kuota 24 jam, proses bersamaan
  - Penolakan dicatat di `audit_events` (`security.access_denied`, `oauth.token_denied`, maks. 1x/menit per alasan); `api_access_logs.applicationId` terisi
  - Anti brute force: 20 kredensial salah per IP / 15 menit
  - Legacy `x-api-key`/JWT tetap jalan dengan header `Deprecation` (`LEGACY_AUTH_ENABLED`), `POST /auth/register` → 410 (`LEGACY_REGISTER_ENABLED`)
  - `TRUST_PROXY` (default `loopback`) untuk membaca IP asli di belakang reverse proxy
  - Uji end-to-end lokal: 23/23 lulus
- [x] **Checkpoint 12: Panduan Integrasi** — Swagger & halaman panduan
  - Swagger: security scheme `OAuth2` (client credentials, `tokenUrl: /oauth/token`), 34 scope dibangkitkan otomatis dari `src/config/scopes.js`
  - Setiap endpoint SIASN mencantumkan scope yang dibutuhkan (ikon gembok) dan respon 401/403/429 gateway; `/oauth/token` & `/oauth/me` terdokumentasi; `x-api-key`/JWT ditandai legacy, `/auth/register` deprecated
  - Swagger UI: `persistAuthorization`, filter, durasi request; tombol **Authorize** langsung meminta token
  - `POST /oauth/token`: parameter `scope` kosong = seluruh izin kredensial (agar Authorize tanpa centang tetap jalan)
  - Dashboard: menu **Panduan** (`/admin/guide`) berisi alur, contoh curl & Node.js (cache token), tabel kode error, aturan keamanan, daftar scope
  - Uji: 10/10 lulus (token & scope, Swagger UI, render panduan tanpa inline style/script)
