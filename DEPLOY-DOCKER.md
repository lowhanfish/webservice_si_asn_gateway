# Deployment Docker

Panduan memasang gateway di server Linux (diuji untuk CentOS 7) memakai Docker
Compose. Image menjalankan Node.js 22 dan Prisma di Debian Bookworm; periksa
`docker --version`, `uname -m`, dan `uname -r` di server tujuan terlebih dahulu.

Setelah terpasang, gateway menyediakan:

| Path | Fungsi |
|---|---|
| `/` | Browser diarahkan ke dashboard; klien API mendapat info JSON |
| `/admin` | Dashboard admin (aplikasi, kredensial, jejak audit, pengguna) |
| `/oauth/token` | Penerbitan access token aplikasi (OAuth2 client credentials) |
| `/apisiasn/1.0/...`, `/api/...` | Proxy ke Web Service SIASN BKN |
| `/api-docs` | Swagger UI |
| `/health` | Status gateway & token BKN |

---

## ⚡ Cara cepat: `deploy.sh`

Cukup satu perintah. Script membangun image, menyinkronkan schema database
(tanpa menghapus data), membuat admin dashboard bila belum ada, mengganti
container, lalu mengecek kesehatan. Jika gateway baru tidak merespons,
container lama otomatis dijalankan kembali.

**Pertama kali** di server:

```sh
git clone https://github.com/lowhanfish/webservice_si_asn_gateway.git /opt/si-asn-gateway
cd /opt/si-asn-gateway
./deploy.sh
```

**Setiap update** berikutnya:

```sh
cd /opt/si-asn-gateway && git pull && ./deploy.sh
```

Catatan:
- Jika `.env` belum ada tetapi container `si-asn-gateway` sedang berjalan,
  konfigurasinya disalin otomatis ke `.env`. Jika tidak ada keduanya, buat
  dulu dengan `cp .env.example .env` lalu isi.
- Jika `CREDENTIAL_ENCRYPTION_KEY` belum ada, script membuatnya di `.env`.
  Jangan diganti setelah ada kredensial aplikasi.
- Container berjalan dengan `--network host` di port `PORT` dari `.env`
  (default 3005), sama seperti instalasi sebelumnya.
- Container sebelumnya disimpan sebagai `si-asn-gateway-old` sampai deploy
  berikutnya. Rollback manual:
  `docker rm -f si-asn-gateway && docker rename si-asn-gateway-old si-asn-gateway && docker start si-asn-gateway`
- Backup database sebelum update yang mengubah `prisma/schema.prisma`
  (lihat `CHECKPOINT.md`).

Bagian di bawah ini menjelaskan langkah manualnya secara rinci.

---

## 0. Prasyarat (cek sebelum mulai)

1. **IP publik keluar server harus ter-whitelist di BKN.** Tanpa itu gateway
   tetap jalan, tetapi semua permintaan ke SIASN ditolak BKN. Cek IP keluar:
   ```sh
   curl ifconfig.me
   ```
2. **MySQL dapat dijangkau dari server**, dan akun database diizinkan dari IP
   server tersebut (firewall MySQL + grant user).
   - `localhost` pada `DATABASE_URL` berarti *container gateway sendiri*, bukan host.
     Untuk MySQL di host, pakai IP host yang dapat dijangkau dari jaringan Docker.
     Untuk MySQL di container lain, pakai nama service pada jaringan Docker yang sama.
   - Password pada URL database harus di-URL-encode jika mengandung karakter khusus.
3. **Docker dan Compose plugin** terpasang:
   ```sh
   docker --version
   docker compose version
   ```
   Pada Compose standalone lama, ganti `docker compose` dengan
   `docker-compose -f compose.yaml` (format Compose 3.8).

---

## 1. Ambil kode

```sh
git clone https://github.com/lowhanfish/webservice_si_asn_gateway.git /opt/si-asn-gateway
cd /opt/si-asn-gateway
```

---

## 2. Siapkan `.env`

`.env` tidak pernah masuk ke git maupun image. Pilih salah satu:

- **Server tambahan untuk database yang sudah dipakai:** salin `.env` dari
  komputer/server lama lewat jalur aman, lalu sesuaikan nilai di tabel bawah.
  ```sh
  # dijalankan dari komputer asal
  scp .env USER@SERVER:/opt/si-asn-gateway/.env
  ```
- **Instalasi baru:** buat dari template.
  ```sh
  cp .env.example .env
  ```

Lalu batasi izin file dan sunting isinya:

```sh
chmod 600 .env
nano .env
```

| Variabel | Nilai di server |
|---|---|
| `DATABASE_URL` | URL MySQL yang dapat dijangkau dari container |
| `CREDENTIAL_ENCRYPTION_KEY` | **Harus sama** di semua server yang memakai database yang sama. Jangan diganti setelah ada kredensial aplikasi, karena Client Secret lama tidak bisa dibuka lagi. Untuk instalasi baru, buat dengan `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | String acak yang panjang (dipakai jalur legacy) |
| `BKN_CONSUMER_KEY`, `BKN_CONSUMER_SECRET`, `TOKEN_AUTHx` | Kredensial BKN yang masih aktif |
| `COOKIE_SECURE` | `true` hanya jika gateway diakses lewat **HTTPS**. Jika `true` tetapi diakses lewat http biasa, login dashboard gagal karena cookie tidak dikirim |
| `TRUST_PROXY` | `loopback` jika memakai reverse proxy di host yang sama (lihat langkah 5); `false` jika tanpa proxy |
| `GATEWAY_BIND_IP` | Kosongkan (default `127.0.0.1`) bila memakai reverse proxy; isi IP interface server bila klien mengakses port 3005 langsung |
| `LEGACY_AUTH_ENABLED` | `true` selama masa transisi; `false` setelah semua klien memakai OAuth |

`NODE_ENV=production` dan `PORT=3005` sudah diatur oleh `compose.yaml`.

---

## 3. Inisialisasi database (hanya untuk database baru)

**Lewati langkah ini** jika database sudah dipakai gateway versi dashboard
(tabel `admin_users`, `applications`, dst. sudah ada dan akun admin sudah dibuat).

Untuk database baru atau yang belum punya tabel dashboard:

```sh
docker compose build gateway
docker compose run --rm gateway ./node_modules/.bin/prisma db push
```

Untuk database yang sudah berisi data, **backup terlebih dahulu** dan tinjau
perubahan schema. Jangan gunakan `--accept-data-loss`. Sinkronisasi schema
dan seed tidak pernah dijalankan otomatis saat container mulai.

Buat akun admin dashboard pertama. Seed membaca `SEED_ADMIN_*` dari `.env`;
jika `SEED_ADMIN_PASSWORD` kosong, password acak dibuat dan **ditampilkan sekali**:

```sh
docker compose run --rm \
  -e SEED_ADMIN_USERNAME=admin -e SEED_ADMIN_NAME="Administrator Gateway" \
  gateway npm run seed
```

Seed tidak mengubah password akun yang sudah ada, kecuali
`SEED_ADMIN_RESET_PASSWORD=true`. Seed tidak lagi membuat akun legacy.

---

## 4. Build dan jalankan

```sh
docker compose build gateway
docker compose up -d gateway
docker compose logs --tail=100 gateway
```

Cek dari server:

```sh
curl -f http://127.0.0.1:3005/
curl -f http://127.0.0.1:3005/health
```

`/health` harus menampilkan `"wso2": "OK"` dan `"auth": "OK"`. Jika gagal,
biasanya IP server belum ter-whitelist BKN atau `TOKEN_AUTHx` sudah kedaluwarsa.
Healthcheck container hanya memeriksa `/` agar tidak meminta token ke BKN.

---

## 5. Akses dari luar (reverse proxy + HTTPS)

Container hanya terikat ke `127.0.0.1:3005`. Akses dari luar sebaiknya lewat
nginx di host dengan HTTPS. Contoh konfigurasi:

```nginx
server {
    listen 443 ssl;
    server_name gateway.konaweselatankab.go.id;

    ssl_certificate     /etc/ssl/certs/gateway.crt;
    ssl_certificate_key /etc/ssl/private/gateway.key;

    # Upload dokumen ke SIASN (multipart) dapat berukuran besar
    client_max_body_size 50m;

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

- `X-Forwarded-For $remote_addr` (bukan `$proxy_add_x_forwarded_for`) mencegah
  klien memalsukan IP; gateway membaca header ini karena `TRUST_PROXY=loopback`.
- Whitelist IP per aplikasi di dashboard bergantung pada IP yang benar. Jika
  nginx berjalan di mesin lain, isi `TRUST_PROXY` dengan IP/CIDR proxy tersebut.
- Dengan HTTPS, set `COOKIE_SECURE=true` lalu `docker compose up -d gateway`.

Buka `https://gateway.konaweselatankab.go.id/` → browser diarahkan ke halaman
login dashboard.

Tanpa reverse proxy: isi `GATEWAY_BIND_IP` dengan IP server, set
`TRUST_PROXY=false`, dan batasi akses port 3005 di firewall hanya untuk klien
yang diizinkan.

---

## 6. Update versi

```sh
cd /opt/si-asn-gateway
git pull
docker compose build gateway
docker compose up -d gateway
docker compose logs --tail=50 gateway
```

Jika rilis baru mengubah `prisma/schema.prisma`, backup database lalu jalankan
`prisma db push` (langkah 3) **sebelum** `up -d`. Baca `CHECKPOINT.md` untuk
melihat perubahan per rilis.

Catatan: batas permintaan aplikasi dihitung di memori proses, sehingga ikut
ter-reset saat container dijalankan ulang, dan berlaku per instance bila
gateway dijalankan di lebih dari satu server.

---

## 7. Alternatif tanpa Compose

```sh
docker build -t si-asn-gateway:1.0.0 .
docker run -d --name si-asn-gateway --restart unless-stopped \
  --env-file .env -e NODE_ENV=production -e PORT=3005 \
  -p 127.0.0.1:3005:3005 \
  --log-opt max-size=10m --log-opt max-file=3 \
  si-asn-gateway:1.0.0
```

Inisialisasi database tanpa Compose:

```sh
docker run --rm --env-file .env si-asn-gateway:1.0.0 ./node_modules/.bin/prisma db push
docker run --rm --env-file .env si-asn-gateway:1.0.0 npm run seed
```

---

## 8. Kirim image dari komputer lain

Jika server tidak bisa build sendiri (mis. tanpa akses internet ke npm), build
image Linux amd64 di komputer lain. Ini memerlukan Docker daemon dan Buildx:

```sh
docker buildx build --platform linux/amd64 --load -t si-asn-gateway:1.0.0 .
docker save -o si-asn-gateway-1.0.0.tar si-asn-gateway:1.0.0
scp si-asn-gateway-1.0.0.tar USER@SERVER:/opt/si-asn-gateway/
```

Di server, dengan `.env` dan `compose.yaml` yang sudah disiapkan:

```sh
docker load -i si-asn-gateway-1.0.0.tar
docker compose up -d --no-build gateway
```

Untuk registry, tag image dengan alamat registry tujuan lalu `docker push`;
kredensial registry dimasukkan melalui `docker login`.
