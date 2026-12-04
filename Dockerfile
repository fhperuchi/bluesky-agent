# Stage 1: Extract Valkey server and CLI binaries from official Valkey image
FROM valkey/valkey:8-alpine AS valkey-source

# Stage 2: Full Node.js runtime and Valkey container
FROM node:22-alpine

# Install runtime dependencies required by Valkey and Alpine
RUN apk add --no-cache libssl3 libcrypto3 tzdata

# Copy Valkey server and CLI binaries
COPY --from=valkey-source /usr/local/bin/valkey-server /usr/local/bin/valkey-server
COPY --from=valkey-source /usr/local/bin/valkey-cli /usr/local/bin/valkey-cli

WORKDIR /app

# Copy dependency manifests
COPY package.json package-lock.json ./

# Install dependencies
RUN npm install

# Copy application sources
COPY . .

# Build the frontend assets for production
RUN npm run build

# Prepare persistent data volume directory for Valkey
RUN mkdir -p /data

# Default port (Render, Fly, etc. automatically override via $PORT)
EXPOSE 3001

# Configure entrypoint script
RUN chmod +x docker-entrypoint.sh
ENTRYPOINT ["/app/docker-entrypoint.sh"]
