# Panduan Deployment Docker ke CentOS 7
## SIASN Gateway Kabupaten Konawe Selatan

Gateway dibangun langsung di server CentOS 7 dengan Docker Compose, sama seperti
website KONI Konsel. Setiap update cukup `git pull` lalu `docker compose up -d --build`.

---

## 0. Server Produksi Saat Ini

| Item | Nilai |
|---|---|
| Domain | https://si-asn-gateway.konaweselatankab.go.id/ |
| Dashboard | https://si-asn-gateway.konaweselatankab.go.id/admin |
| Folder project di server | `/opt/si-asn-gateway` |
| Container | `si-asn-gateway` (`docker compose`, `network_mode: host`, port 3005) |
| Database | MySQL `simpeg_gateway` di server yang sama (`127.0.0.1:3306`) |
| Akses SSH | Lihat `DEPLOY-SERVER.local.md` (tidak di-commit karena repo publik). **Aktifkan Octa terlebih dahulu** sebelum SSH |

Update rutin di server:

```bash
# 1. Aktifkan Octa, lalu SSH ke server
# 2. Di server:
cd /opt/si-asn-gateway
git pull origin main
docker compose up -d --build
curl -s http://127.0.0.1:3005/health
```

Jika build gagal mengunduh image dasar (`DeadlineExceeded` / `i/o timeout` ke
Docker Hub), jalankan `docker pull node:22-bookworm-slim` lalu ulangi build.
Gateway lama tetap berjalan selama `docker compose build` berlangsung.

---

## 1. Arsitektur

- **Container**: Node.js 22 (Debian Bookworm Slim) + Prisma ORM.
- **Jaringan**: `network_mode: "host"`, gateway mendengarkan langsung di port
  `PORT` dari `.env` (default **3005**) pada server.
- **Database**: MySQL yang sudah ada, diatur lewat `DATABASE_URL` di `.env`.
  Karena memakai jaringan host, `127.0.0.1` berarti MySQL di server itu sendiri.
- **Stateless**: semua data (aplikasi, kredensial, log, audit) ada di MySQL,
  jadi container aman di-build ulang atau di-restart kapan saja.
- **Wajib**: IP publik server harus ter-whitelist di BKN.

| Path | Fungsi |
|---|---|
| `/` → `/admin` | Dashboard admin (aplikasi, kredensial, jejak audit, pengguna) |
| `/oauth/token` | Access token untuk aplikasi klien |
| `/apisiasn/1.0/...`, `/api/...` | Proxy ke Web Service SIASN BKN |
| `/api-docs` | Swagger UI |
| `/health` | Status gateway & token BKN |

---

## 2. Deployment Pertama di Server

### 2.1 Clone repository
```bash
sudo yum install -y git
git clone https://github.com/lowhanfish/webservice_si_asn_gateway.git
cd webservice_si_asn_gateway
```

### 2.2 Buat file `.env`
```bash
cp .env.example .env
chmod 600 .env
nano .env
```

Isi minimal:

| Variabel | Keterangan |
|---|---|
| `PORT` | `3005` |
| `DATABASE_URL` | `mysql://<user>:<password>@127.0.0.1:3306/simpeg_gateway`. Karakter khusus di password di-URL-encode (`@` → `%40`) |
| `BKN_CONSUMER_KEY`, `BKN_CONSUMER_SECRET`, `TOKEN_AUTHx` | Kredensial BKN |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | String acak yang panjang |
| `CREDENTIAL_ENCRYPTION_KEY` | Buat sekali dengan `openssl rand -hex 32`. **Jangan diganti** setelah ada kredensial aplikasi |
| `COOKIE_SECURE` | `true` hanya jika diakses lewat HTTPS; `false` jika http biasa (kalau salah, login dashboard gagal) |
| `TRUST_PROXY` | `loopback` (nginx di server yang sama) |

### 2.3 Build dan nyalakan container
```bash
docker compose up -d --build
```

### 2.4 Siapkan tabel database dan akun admin (sekali)
```bash
docker compose exec gateway ./node_modules/.bin/prisma db push --skip-generate
docker compose exec -e SEED_ADMIN_USERNAME=admin gateway npm run seed
```
- `db push` hanya menambah tabel/kolom yang belum ada; data tidak dihapus.
- Seed menampilkan password acak akun admin **sekali**. Simpan, lalu ganti di menu Profil.
- Jika database sudah berisi tabel dan akun admin, kedua perintah ini aman (tidak mengubah apa pun).

### 2.5 Verifikasi
```bash
docker compose ps
curl -I http://127.0.0.1:3005/
curl -s http://127.0.0.1:3005/health
docker compose logs -f gateway
```
`/health` harus menampilkan `"wso2": "OK"` dan `"auth": "OK"`. Jika tidak,
biasanya IP server belum ter-whitelist BKN atau `TOKEN_AUTHx` kedaluwarsa.

---

## 3. Pindah dari Container Lama (sekali saja)

Jika server sudah menjalankan container `si-asn-gateway` lama hasil `docker run`,
salin konfigurasinya ke `.env`, lalu hapus container lama sebelum langkah 2.3:

```bash
cd webservice_si_asn_gateway
docker inspect si-asn-gateway --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep -v -E '^(PATH|NODE_VERSION|YARN_VERSION|HOME|HOSTNAME)=' | grep -v '^$' > .env
chmod 600 .env
echo "CREDENTIAL_ENCRYPTION_KEY=$(openssl rand -hex 32)" >> .env
docker rm -f si-asn-gateway
docker compose up -d --build
```

Lalu lanjutkan langkah 2.4 dan 2.5.

---

## 4. Reverse Proxy Nginx (opsional, untuk domain + HTTPS)

`/etc/nginx/conf.d/siasn-gateway.conf`:

```nginx
server {
    listen 80;
    server_name gateway.konaweselatankab.go.id; # Ganti dengan domain Anda

    # Upload dokumen SIASN (SK, sertifikat) bisa berukuran besar
    client_max_body_size 50M;

    location / {
        proxy_pass http://127.0.0.1:3005;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 90s;
    }
}
```

```bash
sudo nginx -t
sudo systemctl reload nginx
```

`X-Forwarded-For $remote_addr` dipakai agar klien tidak bisa memalsukan IP,
karena whitelist IP per aplikasi di dashboard bergantung pada IP ini.

---

## 5. Lembar Panduan Operasional (Cheat Sheet)

| Perintah | Deskripsi |
|---|---|
| `docker compose up -d --build` | Build ulang kode terbaru dan restart container |
| `docker compose ps` | Cek status container |
| `docker compose logs -f gateway` | Pantau log dan error secara real-time |
| `docker compose restart gateway` | Restart tanpa build ulang (mis. setelah mengubah `.env`) |
| `docker compose down` | Hentikan dan hapus container |
| `docker compose exec gateway ./node_modules/.bin/prisma db push --skip-generate` | Terapkan perubahan schema database |
| `docker compose exec gateway npm run seed` | Buat akun admin dashboard (jika belum ada) |

### Alur update kode (rutin)
```bash
cd /path/to/webservice_si_asn_gateway
git pull origin main
docker compose up -d --build
```

Jika rilis baru mengubah `prisma/schema.prisma` (lihat `CHECKPOINT.md`),
backup database lalu jalankan perintah `prisma db push` dari tabel di atas.

> Catatan: batas permintaan per aplikasi dihitung di memori container,
> sehingga ikut ter-reset setiap container di-restart.
