FROM node:22-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Prisma CLI disertakan untuk sinkronisasi database secara manual.
COPY package.json package-lock.json ./
RUN npm ci --include=dev
COPY prisma ./prisma
RUN ./node_modules/.bin/prisma generate
COPY src ./src

ENV NODE_ENV=production
ENV PORT=3005
USER node
EXPOSE 3005

# Cek proses lokal tanpa meminta token ke BKN.
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "require('http').get({host:'127.0.0.1',port:process.env.PORT||3005,path:'/'},r=>{r.resume();process.exit(r.statusCode===200?0:1)}).on('error',()=>process.exit(1))"

CMD ["node", "src/server.js"]
