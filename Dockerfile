# syntax=docker/dockerfile:1
FROM node:22-bookworm-slim

ARG TARGETARCH=amd64

ENV NODE_ENV=production \
    PORT=8787 \
    DOWNLOAD_CACHE_DIR=/app/.cache/downloads

# ffmpeg embeds tags/artwork/lyrics into downloaded .m4a files; yt-dlp's
# official standalone Linux build does the downloading (no Python needed).
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl ffmpeg \
 && rm -rf /var/lib/apt/lists/* \
 && mkdir -p /app/bin /app/.cache/downloads /app/.cache/tagged \
 && case "${TARGETARCH}" in \
      amd64) ytdlp_asset="yt-dlp_linux" ;; \
      arm64) ytdlp_asset="yt-dlp_linux_aarch64" ;; \
      *) echo "Unsupported TARGETARCH: ${TARGETARCH}" >&2; exit 1 ;; \
    esac \
 && curl -fsSL --retry 3 --retry-delay 2 \
      "https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlp_asset}" \
      -o /app/bin/yt-dlp \
 && chmod +x /app/bin/yt-dlp \
 && /app/bin/yt-dlp --version

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY server ./server

EXPOSE 8787
VOLUME ["/app/.cache"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8787) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/index.mjs"]
