# SimHub — lightweight production image.
#
# The app has no build step and a single runtime dependency (Express), so a
# plain Alpine Node base keeps the final image small. Everything mutable lives
# under /app/data, which should be mounted as a volume.
#
# Runtime: Node.js 24, an LTS line (supported until April 2028), the same
# version CI tests on. Use even-numbered (LTS) releases only: odd ones such as
# 25 are short-lived and stop getting security fixes after six months. See
# SECURITY.md for how base-image and Node updates are kept within their
# patch deadlines; Dependabot proposes new base images weekly.

# --- Dependencies -----------------------------------------------------------
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
# --ignore-scripts: no install-time code from dependencies runs in the build.
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# --- Runtime ----------------------------------------------------------------
FROM node:24-alpine

ENV NODE_ENV=production
WORKDIR /app

# Take the latest Alpine security fixes, and remove the package managers:
# nothing installs packages at runtime, so npm, corepack and yarn would only
# add code (and CVEs) an attacker could use.
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
           /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
           /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Application code is owned by root and read-only to the app user, so a
# compromised process can't rewrite the server. `.dockerignore` excludes
# tests, docs, git metadata, dev scripts and any local data directory.
COPY --from=deps /app/node_modules ./node_modules
COPY package.json server.js seed.js scenario-schema.js ./
COPY lib ./lib
COPY scripts ./scripts
COPY public ./public
COPY exporters ./exporters
COPY importers ./importers

# Which build this is, shown in the app (lib/version.js). The publish
# workflow passes these; a local `docker build` leaves them empty and the app
# calls itself a development build. Declared after the COPYs so a new commit
# only rebuilds this layer.
ARG SIMHUB_BUILD_COMMIT=""
ARG SIMHUB_BUILD_DATE=""
ARG SIMHUB_BUILD_RELEASE="false"
ENV SIMHUB_BUILD_COMMIT=$SIMHUB_BUILD_COMMIT \
    SIMHUB_BUILD_DATE=$SIMHUB_BUILD_DATE \
    SIMHUB_BUILD_RELEASE=$SIMHUB_BUILD_RELEASE

# Persistent flat-file storage: the only writable path. Pre-create it owned by
# the unprivileged `node` user, owner-only, so named volumes inherit it.
RUN mkdir -p data && chown node:node data && chmod 700 data
USER node
VOLUME ["/app/data"]

EXPOSE 3000

# Liveness probe against the unauthenticated /api/health endpoint.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.status === 200 ? 0 : 1)).catch(() => process.exit(1))"

# Run node directly (not via npm) so SIGTERM reaches the server process and
# the graceful-shutdown handler in server.js can flush state.
CMD ["node", "server.js"]
