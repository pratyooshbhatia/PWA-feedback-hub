# Portable standalone Backend Dockerfile (Render Free / Fly / Self-Hosted VPS)
FROM node:22-alpine AS base
WORKDIR /app

# Install only production + tsx runtime dependencies cleanly
COPY package.json ./
RUN npm install --omit=dev && npm install tsx

# Copy strictly backend & shared domain modules (no frontend build artifacts needed)
COPY shared ./shared
COPY backend ./backend

ENV NODE_ENV=production
ENV PORT=4000
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:4000/api/health || exit 1

CMD ["npx", "tsx", "backend/src/server.ts"]
