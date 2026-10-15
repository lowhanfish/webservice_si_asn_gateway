# Deployment Docker ke CentOS 7

Image menjalankan Node.js 22 dan Prisma di Debian Bookworm. Kompatibilitas
dengan kernel dan Docker CentOS 7 harus diuji di server tujuan.
Periksa `docker --version`, `uname -m`, dan `uname -r` terlebih dahulu.
Panduan ini memakai database MySQL yang sudah tersedia.

## 1. Konfigurasi server

Salin source project ke direktori deployment di server (tanpa `node_modules`
dan `.env` lokal). Buat `.env` dari `.env.example` dan isi kredensial di server:

```sh
cp .env.example .env
chmod 600 .env
```

Atur `NODE_ENV=production`, JWT secret yang kuat, kredensial BKN,
dan `DATABASE_URL`. Password pada URL database harus di-URL-encode jika
mengandung karakter khusus. Jangan masukkan `.env` ke image atau registry.

`localhost` pada `DATABASE_URL` berarti container gateway sendiri.
Untuk MySQL pada host CentOS, gunakan IP host yang dapat diakses dari jaringan
Docker; pastikan MySQL menerima koneksi dari jaringan tersebut dan akun
database memiliki izin yang sesuai. Untuk MySQL di container lain, gunakan
nama container/service pada jaringan Docker yang sama.

Port default hanya terikat ke `127.0.0.1:3005`, cocok untuk reverse proxy
di host. Untuk akses langsung dari jaringan, tambahkan `GATEWAY_BIND_IP`
di `.env` dengan IP interface server yang dikehendaki. Pastikan akses jaringan
dibatasi untuk klien yang diizinkan. Gunakan `COOKIE_SECURE=true` jika klien
mengakses lewat HTTPS.

## 2. Build dan inisialisasi

Jika server menyediakan Compose plugin:

```sh
docker compose build gateway
```

Untuk database baru, buat tabel secara eksplisit:

```sh
docker compose run --rm gateway ./node_modules/.bin/prisma db push
```

Untuk database yang sudah berisi data, backup dan tinjau perubahan schema
sebelum menjalankan `db push`. Jangan gunakan `--accept-data-loss`.
Sinkronisasi schema dan seed tidak dijalankan otomatis saat container mulai.

Seed bawaan project memakai password admin tetap dan akan mereset password
akun yang sudah ada. Tinjau `prisma/seed.js` dan ganti password bawaannya
sebelum build jika perlu membuat admin; setelah itu jalankan satu kali:

```sh
docker compose run --rm gateway npm run seed
docker compose up -d gateway
docker compose logs --tail=100 gateway
curl -f http://127.0.0.1:3005/
curl -f http://127.0.0.1:3005/health
```

Healthcheck container memeriksa `/` untuk memastikan HTTP server hidup.
Endpoint `/health` juga meminta token BKN; cek koneksi database secara
terpisah melalui login atau endpoint yang mengakses database.

Jika menggunakan Compose standalone lama, ganti `docker compose` dengan
`docker-compose -f compose.yaml` (file menggunakan format Compose 3.8).

## 3. Alternatif tanpa Compose

```sh
docker build -t si-asn-gateway:1.0.0 .
docker run --rm --env-file .env si-asn-gateway:1.0.0 ./node_modules/.bin/prisma db push
docker run -d --name si-asn-gateway --restart unless-stopped \
  --env-file .env -e NODE_ENV=production -e PORT=3005 \
  -p 127.0.0.1:3005:3005 \
  --log-opt max-size=10m --log-opt max-file=3 \
  si-asn-gateway:1.0.0
```

## 4. Kirim image dari komputer lain

Untuk server Intel/AMD 64-bit, build image Linux amd64. Build ini memerlukan
Docker daemon dan dukungan Buildx pada komputer build:

```sh
docker buildx build --platform linux/amd64 --load -t si-asn-gateway:1.0.0 .
docker save -o si-asn-gateway-1.0.0.tar si-asn-gateway:1.0.0
scp si-asn-gateway-1.0.0.tar USER@SERVER:/path/deployment/
```

Di server, gunakan `.env` dan `compose.yaml` yang sudah disiapkan:

```sh
docker load -i si-asn-gateway-1.0.0.tar
docker compose up -d --no-build gateway
```

Untuk instalasi pertama, jalankan inisialisasi database dari langkah 2
setelah `docker load` dan sebelum `up`. Untuk registry, tag image dengan
alamat registry tujuan lalu `docker push`; kredensial registry dimasukkan
melalui `docker login`.

Pastikan IP publik keluar server gateway terdaftar dalam whitelist BKN.
