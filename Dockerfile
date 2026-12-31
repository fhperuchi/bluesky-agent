# Stage 1: Extract Valkey server and CLI binaries from official Valkey image
FROM valkey/valkey:8-alpine AS valkey-source

# Stage 2: Install dependencies and build the frontend
FROM node:22-alpine AS build

WORKDIR /app

# Copy dependency manifests
COPY package.json package-lock.json ./

# Install the exact dependency versions from the lockfile
RUN npm ci

# Copy application sources
COPY . .

# Build the frontend assets for production
RUN npm run build

# Stage 3: Node.js runtime and Valkey container
FROM node:22-alpine

# Apply Alpine security fixes and install runtime dependencies required by Valkey.
# npm, Corepack and Yarn are removed because their bundled packages have known CVEs
# and the app starts with node directly.
RUN apk upgrade --no-cache \
  && apk add --no-cache libssl3 libcrypto3 tzdata \
  && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
    /usr/local/bin/yarn /usr/local/bin/yarnpkg

# Copy Valkey server and CLI binaries
COPY --from=valkey-source /usr/local/bin/valkey-server /usr/local/bin/valkey-server
COPY --from=valkey-source /usr/local/bin/valkey-cli /usr/local/bin/valkey-cli

WORKDIR /app

# Copy the application with its dependencies and built frontend
COPY --from=build /app ./

# Set group permissions for writable directories so non-root users can write files
RUN usermod -g 1000 node \
    && groupadd -g 1000 app \
    && usermod -aG app node \
    && chown -R node:app /app \
    && chmod -R 750 /app

# Prepare persistent data volume directory for Valkey
RUN mkdir -p /data && chown -R node:app /data

# Default port (Render, Fly, etc. automatically override via $PORT)
EXPOSE 3001

# Configure entrypoint script
RUN chmod +x docker-entrypoint.sh
ENTRYPOINT ["/app/docker-entrypoint.sh"]
