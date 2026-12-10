#!/usr/bin/env bash
# =====================================================================
# Deploy / update SIASN Gateway dengan Docker (satu perintah).
#
#   Pertama kali : git clone <repo> /opt/si-asn-gateway && cd /opt/si-asn-gateway && ./deploy.sh
#   Update       : cd /opt/si-asn-gateway && git pull && ./deploy.sh
#
# Yang dilakukan:
#   1. Menyiapkan .env (jika belum ada, disalin dari container yang sedang berjalan)
#   2. Membuat CREDENTIAL_ENCRYPTION_KEY jika belum ada
#   3. Build image dari kode saat ini
#   4. Sinkron schema database (prisma db push, tanpa menghapus data)
#   5. Membuat akun admin dashboard jika belum ada satu pun
#   6. Mengganti container lama (disimpan sebagai <nama>-old) dan cek kesehatan;
#      jika gagal, otomatis kembali ke container lama
#
# Opsi lewat environment: CONTAINER_NAME, IMAGE_NAME
# =====================================================================
set -euo pipefail

cd "$(dirname "$0")"

NAME="${CONTAINER_NAME:-si-asn-gateway}"
IMAGE="${IMAGE_NAME:-diskominfokonsel/si-asn-gateway}"
TAG="$(git rev-parse --short HEAD 2>/dev/null || date +%Y%m%d%H%M)"

info() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m[!] %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m[x] %s\033[0m\n' "$*"; exit 1; }

command -v docker >/dev/null || fail "Docker belum terpasang."
container_exists() { docker inspect "$1" >/dev/null 2>&1; }

# ---------------------------------------------------------------------
info "1/6 Menyiapkan .env"
if [ ! -f .env ]; then
  if container_exists "$NAME"; then
    docker inspect "$NAME" --format '{{range .Config.Env}}{{println .}}{{end}}' \
      | grep -v -E '^(PATH|NODE_VERSION|YARN_VERSION|HOME|HOSTNAME)=' \
      | grep -v '^$' > .env
    echo "    .env disalin dari konfigurasi container '$NAME' yang sedang berjalan."
  else
    fail "File .env belum ada. Jalankan: cp .env.example .env, isi kredensialnya, lalu ulangi ./deploy.sh"
  fi
fi
chmod 600 .env

if ! grep -q -E '^CREDENTIAL_ENCRYPTION_KEY=[0-9a-fA-F]{64}' .env; then
  sed -i.bak '/^CREDENTIAL_ENCRYPTION_KEY=/d' .env && rm -f .env.bak
  NEW_KEY="$(openssl rand -hex 32 2>/dev/null || head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  echo "CREDENTIAL_ENCRYPTION_KEY=$NEW_KEY" >> .env
  warn "CREDENTIAL_ENCRYPTION_KEY baru dibuat di .env. JANGAN diganti/dihapus setelah ada kredensial aplikasi."
fi

# Docker --env-file tidak membuang tanda kutip; buat salinan bersih sementara.
ENV_FILE="$(mktemp)"
trap 'rm -f "$ENV_FILE"' EXIT
chmod 600 "$ENV_FILE"
grep -v -E '^\s*(#|$)' .env \
  | sed -E "s/^([A-Za-z_][A-Za-z0-9_]*)=[\"'](.*)[\"'][[:space:]]*$/\1=\2/" > "$ENV_FILE"

PORT="$(grep -E '^PORT=' "$ENV_FILE" | tail -1 | cut -d= -f2)"
PORT="${PORT:-3005}"

run_once() { docker run --rm --network host --env-file "$ENV_FILE" "$IMAGE:$TAG" "$@"; }

# ---------------------------------------------------------------------
info "2/6 Build image $IMAGE:$TAG"
docker build -t "$IMAGE:$TAG" -t "$IMAGE:latest" .

# ---------------------------------------------------------------------
info "3/6 Sinkron schema database (tanpa menghapus data)"
run_once ./node_modules/.bin/prisma db push --skip-generate

# ---------------------------------------------------------------------
info "4/6 Cek akun admin dashboard"
ADMIN_COUNT="$(run_once node -e "
const { PrismaClient } = require('@prisma/client');
const p = new PrismaClient();
p.adminUser.count().then(n => { console.log(n); return p.\$disconnect(); });
" | tail -1)"
if [ "$ADMIN_COUNT" = "0" ]; then
  echo "    Belum ada admin dashboard, membuat akun pertama..."
  run_once npm run --silent seed
else
  echo "    Sudah ada $ADMIN_COUNT akun dashboard, seed dilewati."
fi

# ---------------------------------------------------------------------
info "5/6 Mengganti container"
if container_exists "$NAME-old"; then docker rm -f "$NAME-old" >/dev/null; fi
HAD_OLD=0
if container_exists "$NAME"; then
  docker stop "$NAME" >/dev/null
  docker rename "$NAME" "$NAME-old"
  HAD_OLD=1
  echo "    Container lama disimpan sebagai '$NAME-old'."
fi

docker run -d --name "$NAME" --network host --restart unless-stopped \
  --env-file "$ENV_FILE" -e NODE_ENV=production \
  --log-opt max-size=10m --log-opt max-file=3 \
  "$IMAGE:$TAG" >/dev/null

# ---------------------------------------------------------------------
info "6/6 Cek kesehatan http://127.0.0.1:$PORT/"
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/" >/dev/null 2>&1; then
    echo
    echo "    ✅ Deploy berhasil: $IMAGE:$TAG"
    echo "    Dashboard : http://<IP-server>:$PORT/admin"
    echo "    Log       : docker logs -f --tail=100 $NAME"
    [ "$HAD_OLD" = 1 ] && echo "    Rollback  : docker rm -f $NAME && docker rename $NAME-old $NAME && docker start $NAME"
    exit 0
  fi
  sleep 1
done

warn "Gateway baru tidak merespons. Log terakhir:"
docker logs --tail=40 "$NAME" || true
docker rm -f "$NAME" >/dev/null || true
if [ "$HAD_OLD" = 1 ]; then
  docker rename "$NAME-old" "$NAME"
  docker start "$NAME" >/dev/null
  fail "Dikembalikan ke container lama. Periksa log di atas."
fi
fail "Deploy gagal. Periksa log di atas."
