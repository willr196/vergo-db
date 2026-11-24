# ---- build stage ----
# Node 24 (LTS). Node 20 went out of support in April 2026, and Prisma 7 and
# Sentry 11 need 20.19 or later.
FROM node:24-alpine AS build
WORKDIR /app

COPY package*.json ./
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npm ci
RUN npx prisma generate

# bring in source (this must include /public)
COPY . .
RUN npm run build
RUN npm prune --omit=dev

# ---- runtime stage ----
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000

# Run as non-root for safer container defaults
RUN addgroup -S app && adduser -S app -G app

# node_modules with generated prisma client
COPY --from=build /app/node_modules ./node_modules
COPY package*.json ./

# compiled app, prisma, and PUBLIC assets
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
# The release command's prisma migrate deploy reads its database URL here.
COPY --from=build /app/prisma.config.ts ./
COPY --from=build /app/public ./public
COPY --from=build /app/views ./views
COPY --from=build /app/content ./content
COPY --from=build /app/scripts ./scripts

RUN chown -R app:app /app
USER app

HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- "http://127.0.0.1:${PORT:-3000}/health" || exit 1

EXPOSE 3000
CMD ["npm", "start"]
