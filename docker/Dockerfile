FROM node:20-alpine AS base

RUN apk add --no-cache tini curl
WORKDIR /app

# Dependencies
COPY package*.json ./
RUN npm ci --production && npm cache clean --force

# Source
COPY src/ ./src/

# Non-root user
RUN addgroup -g 1001 -S crosspay && \
    adduser -S crosspay -u 1001 -G crosspay && \
    chown -R crosspay:crosspay /app

USER crosspay

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD curl -f http://localhost:3000/health || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "src/server.js"]
