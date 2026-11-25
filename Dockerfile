# The production image of the site (ADR 0003). Built by CI; the server pulls
# it by tag. It also carries the scripts the server runs beside the site:
# the migrations (scripts/migrate.ts), the retention job
# (scripts/retention.ts), and the removal of named accounts
# (scripts/remove-accounts.ts). Node 24 runs their TypeScript directly.

FROM node:24-alpine AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# `next build` renders the root layout, which checks the runtime environment.
# Placeholders satisfy it: nothing connects at build, no real secret is
# needed, and none of these values stays in the image.
RUN DATABASE_URL=postgres://build:build@127.0.0.1:1/none \
    BASE_URL=https://ecoleonline.fr \
    EMAIL_TRANSPORT=brevo BREVO_API_KEY=build-placeholder EMAIL_FROM=no-reply@ecoleonline.fr \
    CONTACT_EMAIL=contact@ecoleonline.fr \
    MATHS_CHECKER_SECRET=build-time-placeholder-secret \
    PUBLISHER_NAME=build PUBLISHER_ADDRESS=build PUBLISHER_PHONE=build \
    PUBLISHER_REGISTRATION=build PUBLICATION_DIRECTOR=build \
    npx next build

FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM node:24-alpine
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
# The standalone server, then the full production dependencies the scripts
# need (the server's own traced subset is contained in them). The node user
# owns .next, where Next writes its cache.
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build /app/public ./public
COPY package.json ./
COPY migrations ./migrations
COPY scripts ./scripts
COPY src/server ./src/server
USER node
EXPOSE 3000
CMD ["node", "server.js"]
