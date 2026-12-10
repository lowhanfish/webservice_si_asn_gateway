# Webservice SI-ASN BKN Gateway 🚀

Smart Reverse Proxy & API Gateway perantara untuk integrasi Web Service SI-ASN BKN (`SIASNAPI-SIMPEG`).

Aplikasi ini bertindak sebagai jembatan pada server yang memiliki IP Publik ter-whitelist oleh BKN. Aplikasi daerah (seperti **SIMPEG**, **Absensi**, **E-Kinerja**, dll.) cukup mengirimkan request ke gateway ini tanpa perlu mengelola dan menyuntikkan token otentikasi BKN secara manual.

---

## 📑 Daftar Isi
- [Latar Belakang & Arsitektur](#-latar-belakang--arsitektur)
- [Struktur Direktori (Modular ala NestJS)](#-struktur-direktori-arsitektur-modular-ala-nestjs)
- [Mekanisme Otentikasi Dual-Token BKN](#-mekanisme-otentikasi-dual-token)
- [Fitur Utama Gateway](#-fitur-utama-gateway)
- [Katalog Modul & Endpoint (22 Tag, 100 Endpoint)](#-katalog-modul--endpoint)
- [Panduan Instalasi & Menjalankan](#-panduan-instalasi--menjalankan)
- [Konfigurasi Environment (.env)](#-konfigurasi-environment-env)
- [Akun Admin Dashboard & Seeding](#-akun-admin-dashboard)
- [Panduan Integrasi Aplikasi Klien](#-panduan-integrasi-aplikasi-klien)
  - [1. Mengakses Swagger UI](#1-mengakses-swagger-ui)
  - [2. Autentikasi Pengguna & HttpOnly Cookie](#2-autentikasi-pengguna--httponly-cookie)
  - [3. Pemantauan & Riwayat Audit Log (Prisma Studio)](#3-pemantauan--riwayat-audit-log-prisma-studio)
  - [4. Contoh Request GET (Data Riwayat)](#4-contoh-request-get-data-riwayat)
  - [5. Contoh Request POST (Kirim Data JSON)](#5-contoh-request-post-kirim-data-json)
  - [6. Contoh Upload Dokumen (Multipart/Form-Data)](#6-contoh-upload-dokumen-multipartform-data)
  - [7. Contoh Download Dokumen Berkas (PDF)](#7-contoh-download-dokumen-berkas-pdf)
- [Menjalankan di Server Produksi (PM2)](#-menjalankan-di-server-produksi-pm2)
- [Status Code & Penanganan Error](#-status-code--penanganan-error)
- [Catatan Keamanan](#-catatan-keamanan)

---

## 🏛 Latar Belakang & Arsitektur

Web Service SI-ASN BKN menerapkan aturan keamanan ketat berupa **IP Whitelisting**. Hanya IP Publik server instansi/daerah yang didaftarkan ke BKN yang diperkenankan mengakses endpoint API BKN (`apimws.bkn.go.id:8243`).

Jika aplikasi daerah (SIMPEG lokal di intranet atau server lain) menembak langsung ke BKN, koneksi akan ditolak. Dengan memasang gateway ini pada server ber-IP ter-whitelist, seluruh aplikasi daerah dapat bertukar data dengan BKN secara aman dan terpusat.

```text
┌───────────────────────────────┐
│     Aplikasi Daerah (Klien)   │
│   (SIMPEG, E-Kinerja, dsb.)   │
└──────────────┬────────────────┘
               │  1. Request biasa tanpa token BKN
               │     GET /apisiasn/1.0/pns/data-utama/{nip}
               ▼
┌───────────────────────────────────────────────────────────────┐
│              WEBSERVICE SI-ASN BKN GATEWAY                    │
│           (Server Ber-IP Publik Ter-Whitelist)                │
│                                                               │
│   • Mengambil / me-refresh token WSO2 OAuth2                  │
│   • Mengambil token SSO BKN dari .env                         │
│   • Menyuntikkan:                                             │
│       - Header 'Authorization: Bearer <wso2_token>'           │
│       - Header 'Auth: Bearer <sso_token>'                     │
│   • Meneruskan request, streaming upload file, atau download  │
│   • Auto-retry 1x jika token hangus (401)                     │
└──────────────┬────────────────────────────────────────────────┘
               │  2. Request lengkap dengan Dual-Token
               ▼
┌───────────────────────────────┐
│      SERVER SI-ASN BKN        │
│   (apimws.bkn.go.id:8243)     │
└───────────────────────────────┘
```

---

## 🏗 Struktur Direktori (Arsitektur Modular ala NestJS)

Aplikasi dibangun dengan pola **Feature-Based Module** (setiap fitur memiliki folder mandiri yang memuat `controller` dan `routes`):

```text
src/
├── config/
│   └── bkn.config.js          # Konfigurasi environment & URL BKN
├── services/
│   └── tokenService.js        # Service token WSO2 OAuth2 & SSO BKN
├── helpers/
│   ├── bknClient.js           # HTTP Client terpusat (auto-inject token & streaming)
│   └── responseHandler.js     # Helper format respon standar
├── modules/                   # <--- MODUL FITUR MANDIRI
│   ├── pns/                   # Modul PNS & 26 Riwayat (controller + routes)
│   ├── jabatan/               # Modul Jabatan
│   ├── skp/                   # Modul SKP, SKP 2022, & Kinerja Periodik
│   ├── angkakredit/           # Modul Angka Kredit
│   ├── cpns/                  # Modul CPNS & Pengadaan
│   ├── diklat/                # Modul Diklat & Kursus
│   ├── hukdis/                # Modul Hukuman Disiplin
│   ├── kgb/                   # Modul KGB & Masa Kerja
│   ├── pensiun/               # Modul Pensiun
│   ├── kp/                    # Modul Kenaikan Pangkat
│   ├── keluarga/              # Modul Pasangan & Anak
│   ├── kompetensi/            # Modul Kompetensi & Potensi
│   ├── penghargaan/           # Modul Penghargaan
│   ├── sertifikasi/           # Modul Sertifikasi
│   ├── tubel/                 # Modul Tugas Belajar
│   ├── talenta/               # Modul Talent Mapping & Gelar
│   ├── nonasn/                # Modul Non-ASN & IDIS
│   ├── referensi/             # Modul Referensi Unor
│   ├── dokumen/               # Modul Upload Berkas & Streaming Download
│   └── dashboard/             # Modul Dashboard Aktivitas
├── routes/
│   └── index.js               # Router Aggregator utama
├── docs/
│   └── swagger.json           # Spesifikasi OpenAPI 3.0
└── server.js                  # Entry point Express Server
```

---

## 🔑 Mekanisme Otentikasi Dual-Token

Setiap request ke Web Service SI-ASN BKN memerlukan dua header otentikasi sekaligus:

1. **`Authorization: Bearer <token_wso2>`**:
   - Dikelola **otomatis** oleh Gateway melalui mekanisme OAuth2 Client Credentials (`BKN_CONSUMER_KEY` & `BKN_CONSUMER_SECRET`).
   - Gateway menyimpan token ini di memori (*in-memory cache*) dan otomatis me-refresh sebelum masa aktifnya berakhir.
2. **`Auth: Bearer <token_sso>`**:
   - Diambil dari variabel `TOKEN_AUTHx` di file `.env`.
   - Disematkan otomatis pada setiap request keluar ke BKN.

---

## ✨ Fitur Utama Gateway

- **Transparent Passthrough (Reverse Proxy Dinamis):** Meneruskan semua HTTP Method (`GET`, `POST`, `PUT`, `DELETE`) tanpa perlu koding per endpoint.
- **Dukungan Berkas & Dokumen:**
  - Meneruskan upload berkas (`multipart/form-data`) seperti SK, sertifikat, dan foto profil.
  - Meneruskan unduhan dokumen PDF secara *binary stream*.
- **Auto-Retry & Self-Healing:** Jika BKN mengembalikan respon `401 Unauthorized`, gateway secara otomatis mengosongkan cache token WSO2, meminta token baru, dan mencoba kembali request tersebut 1 kali.
- **Swagger UI Interaktif:** Menyediakan katalog dokumentasi interaktif bagi developer daerah di endpoint `/api-docs`.
- **Health Check Endpoint:** Endpoint `/health` untuk memantau status gateway dan kesiapan token BKN.

---

## 📚 Katalog Modul & Endpoint

Gateway ini mencakup **91 endpoint** yang dikelompokkan ke dalam **20 modul** sesuai dokumen resmi BKN:

| No | Modul / Tag | Deskripsi Singkat | Contoh Endpoint Utama |
|---|---|---|---|
| 1 | **Data Utama & Riwayat PNS** | Pengambilan data profil dan 26 jenis riwayat PNS | `GET /pns/data-utama/{nipBaru}`<br>`GET /pns/rw-jabatan/{nipBaru}` |
| 2 | **Jabatan** | CRUD riwayat jabatan struktural / fungsional | `POST /jabatan/save`<br>`DELETE /jabatan/delete/{id}` |
| 3 | **Kinerja & SKP** | Manajemen SKP 2021, SKP 2022, & Kinerja Periodik | `POST /skp22/save`<br>`POST /skp22/document/save` |
| 4 | **Angka Kredit** | Manajemen Penetapan Angka Kredit (PAK) | `POST /angkakredit/save`<br>`POST /angkakredit/document/save` |
| 5 | **CPNS & Pengadaan** | Pengadaan ASN dan penetapan NIP | `POST /cpns/save`<br>`GET /pengadaan/list-pengadaan-instansi` |
| 6 | **Diklat & Kursus** | Riwayat diklat struktural dan kursus | `POST /diklat/document/save`<br>`POST /kursus/save` |
| 7 | **Hukuman Disiplin** | Pencatatan riwayat hukdis | `GET /hukdis/id/{id}`<br>`POST /hukdis/save` |
| 8 | **KGB & Masa Kerja** | Kenaikan gaji berkala & peninjauan masa kerja | `POST /kgb/save`<br>`DELETE /kgb/delete/{id}` |
| 9 | **Pemberhentian & Pensiun** | Usulan pensiun dan pemberhentian PNS | `GET /pns/list-pensiun-instansibynip`<br>`GET /pns/list-pensiun-instansi` |
| 10 | **Kenaikan Pangkat (KP)** | Pengecekan usulan KP instansi | `GET /pns/kp-instansi-byId`<br>`GET /pns/list-kp-instansi` |
| 11 | **Keluarga** | Riwayat data pasangan dan anak | `POST /keluarga/pasangan/save`<br>`POST /keluarga/anak/save` |
| 12 | **Kompetensi & Potensi** | Asesmen kompetensi dan pemetaan potensi | `POST /kompetensi/kompetensi/save`<br>`POST /kompetensi/potensi/save` |
| 13 | **Penghargaan** | Riwayat tanda jasa / penghargaan | `POST /penghargaan/save`<br>`POST /penghargaan/document/save` |
| 14 | **Sertifikasi** | Riwayat sertifikasi profesi | `POST /sertifikasi/save`<br>`DELETE /sertifikasi/delete/{id}` |
| 15 | **Tugas Belajar** | Riwayat izin / tugas belajar (Tubel) | `POST /tubel/save` |
| 16 | **Pencantuman Gelar & Talenta** | Usulan pencantuman gelar & Talent Mapping | `GET /partition/list-pg-instansi`<br>`POST /tm/talentmapping-save` |
| 17 | **Non ASN & IDIS** | Data non-ASN dan integrasi pelaporan IDIS | `GET /nonasn/data/{nik}`<br>`GET /idis/usulan-pelaporan` |
| 18 | **Referensi** | Referensi unit organisasi (Unor) dsb. | `GET /referensi/ref-unor` |
| 19 | **Dokumen & Unggah Berkas** | Download dokumen PDF streaming & upload berkas | `GET /download-dok?filePath=...`<br>`POST /upload-dok-rw`<br>`POST /upload-photo` |
| 20 | **Dashboard** | Aktivitas harian internal BKN | `DELETE /dashboard/aktivity/delete/{id}` |

---

## 🛠 Panduan Instalasi & Menjalankan

### Kebutuhan Sistem
- **Node.js**: Versi `>= 18.0.0` (Direkomendasikan Node.js LTS v20.x)
- **NPM**: Versi `>= 9.0.0`

### 1. Kloning Repository
```bash
git clone https://github.com/lowhanfish/webservice_si_asn_gateway.git
cd webservice_si_asn_gateway
```

### 2. Pasang Dependensi
```bash
npm install
```

### 3. Siapkan Konfigurasi `.env`
Salin template konfigurasi:
```bash
cp .env.example .env
```
Buka file `.env` dan sesuaikan kredensial BKN serta URL database MySQL (`DATABASE_URL`).

### 4. Sinkronisasi Database & Seed Akun Admin
Sinkronisasikan struktur tabel ke database MySQL `simpeg_gateway` dan buat akun admin dashboard (lihat bagian Akun Admin Dashboard):
```bash
npx prisma db push
npm run seed
```

### 5. Jalankan Aplikasi
Mode Pengembangan (dengan auto-reload):
```bash
npm run dev
```

Mode Standar:
```bash
npm start
```

---

## ⚙️ Konfigurasi Environment (`.env`)

| Variabel | Tipe | Contoh / Keterangan |
|---|---|---|
| `PORT` | Integer | `3005` (Port gateway berjalan) |
| `NODE_ENV` | String | `development` atau `production` |
| `DATABASE_URL` | String | `mysql://root:root@localhost:3306/simpeg_gateway` |
| `JWT_ACCESS_SECRET` | String | Kunci rahasia JWT Access Token |
| `JWT_REFRESH_SECRET` | String | Kunci rahasia JWT Refresh Token |
| `BKN_BASE_URL` | URL | `https://apimws.bkn.go.id:8243/apisiasn/1.0` |
| `BKN_OAUTH2_URL` | URL | `https://apimws.bkn.go.id/oauth2/token` |
| `BKN_CONSUMER_KEY` | String | Consumer Key aplikasi dari API Manager BKN |
| `BKN_CONSUMER_SECRET` | String | Consumer Secret aplikasi dari API Manager BKN |
| `TOKEN_AUTHx` | String | Token JWT SSO SIASN BKN yang masih aktif |
| `BKN_SSO_MODE` | String | `manual` (direkomendasikan, memakai `TOKEN_AUTHx`) atau `auto` |

---

## 👑 Akun Admin Dashboard

Akun admin dashboard dibuat dengan `npm run seed` dari variabel `.env`:

| Variabel | Keterangan |
|---|---|
| `SEED_ADMIN_USERNAME` | Username (default `admin`) |
| `SEED_ADMIN_NAME` | Nama tampilan |
| `SEED_ADMIN_EMAIL` | Email (opsional) |
| `SEED_ADMIN_PASSWORD` | Kosongkan agar password acak dibuat dan **ditampilkan sekali** di terminal |
| `SEED_ADMIN_RESET_PASSWORD` | `true` untuk mereset password akun yang sudah ada |

```bash
npm run seed
```

> [!WARNING]
> Jangan menulis password atau API key di README, CHECKPOINT, atau file lain yang masuk ke git. Ganti password lewat menu **Profil** di dashboard.

---

## 🖥️ Dashboard Admin & Akses API Aplikasi (OAuth2)

Sejak Checkpoint 10, setiap aplikasi yang ingin mengakses data SIASN **didaftarkan lewat dashboard** dan memakai **OAuth2 client credentials**. Registrasi mandiri `POST /auth/register` sudah ditutup (HTTP 410).

### Dashboard `/admin`
- Login dengan akun dashboard (dibuat oleh `npm run seed` dari `SEED_ADMIN_*` di `.env`, atau oleh admin di menu **Pengguna**).
- Peran: **Administrator** (kelola semua), **Operator** OPD (mengajukan aplikasi, memegang aplikasinya sendiri), **Auditor** (hanya membaca).
- Per aplikasi: whitelist IP/CIDR & Origin, batas permintaan/menit, kuota/24 jam, proses bersamaan, serta kredensial (Client ID/Secret) dengan **izin per modul** (`pns:read`, `jabatan:write`, …; daftar lengkap di `src/config/scopes.js`).

### Alur integrasi aplikasi
1. Minta **Client ID** (`sgw_…`) dan **Client Secret** (`sgs_…`) ke admin gateway. Simpan di backend, bukan di frontend.
2. Ambil access token (berlaku maks. 15 menit, tanpa refresh token). Simpan Client ID/Secret
   di variabel lingkungan backend, jangan ditulis langsung di kode atau perintah:
   ```bash
   # CLIENT_ID dan CLIENT_SECRET diambil dari environment / secret store aplikasi
   curl -X POST http://localhost:3005/oauth/token \
     -u "$CLIENT_ID:$CLIENT_SECRET" \
     -d grant_type=client_credentials
   # opsional: -d "scope=pns:read" untuk membatasi izin token
   ```
   Respons: `{ "access_token": "sga_…", "token_type": "Bearer", "expires_in": 900, "scope": "pns:read jabatan:write" }`
3. Panggil endpoint SIASN dengan token tersebut:
   ```bash
   curl http://localhost:3005/apisiasn/1.0/pns/data-utama/199001012020011001 \
     -H "Authorization: Bearer $ACCESS_TOKEN"
   ```
4. Uji token & lihat identitas aplikasi: `GET /oauth/me`.

| Kode | Arti |
|---|---|
| `401 invalid_client` | Client ID/Secret salah, kredensial dicabut/kedaluwarsa, atau aplikasi tidak aktif |
| `401 invalid_token` | Access token salah, dicabut, atau kedaluwarsa → minta token baru |
| `403 access_denied` | IP atau Origin tidak termasuk daftar yang diizinkan |
| `403 insufficient_scope` | Token tidak punya izin untuk modul/method tersebut |
| `429 rate_limited` | Batas per menit, kuota 24 jam, atau proses bersamaan terlampaui (lihat header `Retry-After`) |

### Jalur lama (legacy)
`x-api-key` dan JWT cookie dari Checkpoint 7 masih diterima selama masa transisi; responsnya diberi header `Deprecation: true`. Matikan dengan `LEGACY_AUTH_ENABLED=false` setelah semua klien pindah.

> [!IMPORTANT]
> - `CREDENTIAL_ENCRYPTION_KEY` harus sama di setiap server yang memakai database yang sama, dan tidak boleh diganti setelah ada kredensial.
> - Batas permintaan dihitung di memori proses: bila gateway dijalankan lebih dari satu instance, batas berlaku per instance.
> - Di belakang reverse proxy, atur `TRUST_PROXY` (default `loopback`) agar IP klien terbaca benar untuk whitelist IP.

---

## 💻 Panduan Integrasi Aplikasi Klien

Aplikasi klien (SIMPEG / E-Kinerja) dapat memanggil gateway menggunakan prefix:
- `/apisiasn/1.0/...` (identik persis dengan URL BKN asli)
- `/api/...` (alias singkat)

### 1. Mengakses Swagger UI
Buka browser dan akses:
```text
http://localhost:3005/api-docs
```
Gunakan antarmuka ini untuk melihat daftar parameter, query, dan mencoba endpoint secara interaktif.

Untuk mencoba endpoint: klik **Authorize** → bagian **OAuth2**, isi Client ID (`sgw_…`) dan Client Secret (`sgs_…`), centang scope yang dimiliki kredensial (atau biarkan kosong untuk semua izin), lalu **Authorize**. Swagger meminta access token ke `/oauth/token` secara otomatis. Scope yang dibutuhkan setiap endpoint tertera di deskripsinya.

Panduan lengkap untuk pengembang (contoh curl & Node.js, kode error, daftar scope) ada di dashboard: menu **Panduan** (`/admin/guide`).

---

### 2. Autentikasi Pengguna & HttpOnly Cookie

Gateway ini menerapkan perlindungan akses berbasis **HttpOnly Cookie** dan **API Key**:

#### A. Registrasi Pengguna Baru (`POST /auth/register`) — *ditutup sejak Checkpoint 10, lihat bagian Dashboard Admin*
Setiap aplikasi pemohon wajib mendaftar dan mencantumkan nama aplikasi serta keperluannya:
```bash
curl -X POST "http://localhost:3005/auth/register" \
     -H "Content-Type: application/json" \
     -d '{
       "name": "Operator SIMPEG",
       "username": "simpeg_konsel",
       "email": "simpeg@konaweselatankab.go.id",
       "password": "PasswordKuat123!",
       "appName": "SIMPEG Konawe Selatan",
       "purpose": "untuk integrasi simpegda",
       "allowedDomains": "simpeg.konaweselatankab.go.id"
     }'
```

#### B. Login Pengguna (`POST /auth/login`)
Login akan otomatis menaruh `access_token` dan `refresh_token` ke dalam **HttpOnly Cookie** di browser/klien:
```bash
curl -X POST "http://localhost:3005/auth/login" \
     -H "Content-Type: application/json" \
     -c cookies.txt \
     -d '{
       "username": "simpeg_konsel",
       "password": "PasswordKuat123!"
     }'
```

#### C. Memanggil Endpoint BKN dengan Cookie atau API Key
- **Menggunakan Cookie:**
  ```bash
  curl -X GET "http://localhost:3005/apisiasn/1.0/pns/data-utama/198309222014101001" \
       -b cookies.txt
  ```
- **Menggunakan Header `x-api-key` (Alternatif Server-to-Server):**
  ```bash
  curl -X GET "http://localhost:3005/apisiasn/1.0/pns/data-utama/198309222014101001" \
       -H "x-api-key: gw_xxxxxxxxx"
  ```

---

### 3. Pemantauan & Riwayat Audit Log (Prisma Studio)
Anda dapat memantau pengguna terdaftar, keperluan integrasi, serta riwayat akses API dan domain secara visual melalui browser:
```bash
npx prisma studio
```
Buka browser ke `http://localhost:5555` untuk melihat tabel `users`, `refresh_tokens`, dan `api_access_logs`.

---

### 2. Contoh Request GET (Data Riwayat)

**cURL:**
```bash
curl -X GET "http://localhost:3005/apisiasn/1.0/pns/data-utama/198309222014101001" \
     -H "Accept: application/json"
```

**JavaScript (Fetch):**
```javascript
const response = await fetch('http://localhost:3005/apisiasn/1.0/pns/rw-jabatan/198309222014101001');
const result = await response.json();
console.log(result.data);
```

**PHP (cURL):**
```php
$ch = curl_init('http://localhost:3005/apisiasn/1.0/pns/data-utama/198309222014101001');
curl_setopt($ch, CURLOPT_RETURNTRANSFER, true);
$response = curl_exec($ch);
curl_close($ch);

$data = json_decode($response, true);
print_r($data);
```

---

### 3. Contoh Request POST (Kirim Data JSON)

Contoh menyimpan riwayat kursus baru:

**cURL:**
```bash
curl -X POST "http://localhost:3005/apisiasn/1.0/kursus/save" \
     -H "Content-Type: application/json" \
     -d '{
       "pnsOrangId": "F3C9EE2AA9110064E040640A02025755",
       "namaKursus": "Bimtek Penerapan SPBE",
       "institusiPenyelenggara": "Kementerian Kominfo",
       "jenisDiklatId": "1",
       "jenisKursusId": "2",
       "jumlahJam": 32,
       "tahunKursus": 2024,
       "tanggalKursus": "10-05-2024",
       "tanggalSelesaiKursus": "14-05-2024",
       "nomorSertipikat": "500/KOMINFO/2024"
     }'
```

---

### 4. Contoh Upload Dokumen (Multipart/Form-Data)

Untuk mengunggah berkas SK atau sertifikat:

**cURL:**
```bash
curl -X POST "http://localhost:3005/apisiasn/1.0/upload-dok-rw" \
     -F "id_riwayat=8ae483a5..." \
     -F "id_ref_dokumen=872" \
     -F "file=@/path/to/sk_jabatan.pdf"
```

---

### 5. Contoh Download Dokumen Berkas (PDF)

Path file didapatkan dari atribut `path` pada response data riwayat PNS (misal: `dms/F3C9EE2AA9110064E040640A02025755/xxx.pdf`):

**cURL:**
```bash
curl -X GET "http://localhost:3005/apisiasn/1.0/download-dok?filePath=dms/F3C9EE2AA9110064E040640A02025755/xxx.pdf" \
     --output "dokumen_sk.pdf"
```

---

## 🚀 Menjalankan di Server Produksi (PM2)

Gunakan **PM2** agar service gateway tetap berjalan di latar belakang dan otomatis menyala kembali jika server reboot:

1. Install PM2 secara global:
   ```bash
   npm install -g pm2
   ```
2. Jalankan aplikasi:
   ```bash
   pm2 start src/server.js --name "si-asn-gateway"
   ```
3. Simpan state PM2:
   ```bash
   pm2 save
   pm2 startup
   ```
4. Cek log operasional:
   ```bash
   pm2 logs si-asn-gateway
   ```

---

## 🚦 Status Code & Penanganan Error

Gateway meneruskan respon status HTTP dari server BKN secara utuh:

- `200 OK`: Request sukses diproses oleh BKN.
- `400 Bad Request`: Format data / parameter yang dikirim salah atau tidak sesuai aturan validasi BKN.
- `401 Unauthorized`: Token BKN tidak valid / kedaluwarsa (Gateway otomatis me-refresh token WSO2).
- `404 Not Found`: Data riwayat atau NIP tidak ditemukan di server BKN.
- `502 Bad Gateway`: Terjadi jika server BKN sedang *down*, tidak bisa dijangkau dari server gateway, atau timeout.

---

## 🔒 Catatan Keamanan

1. **JANGAN PERNAH** mem-push file `.env` ke Git. File [`.gitignore`](.gitignore) sudah diatur untuk mengabaikan file `.env`.
2. Jika gateway ini dipasang pada server publik, pastikan port aplikasi (default: `3005`) dilindungi dengan firewall sehingga hanya bisa diakses oleh IP server SIMPEG internal Anda, atau pasang reverse proxy Nginx dengan API Key lokal / Basic Auth.
