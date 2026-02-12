# Hocuspocus Server Dockerfile
# Phase 1: Minimal Y.js collaboration server

FROM node:20-alpine

WORKDIR /app

# Copy package files first for better caching
COPY package.json package-lock.json* ./

# Install dependencies
RUN npm ci --only=production

# Copy source code
COPY src/ ./src/

# Expose the WebSocket port
EXPOSE 1234

# Environment variables
ENV PORT=1234
ENV NODE_ENV=production

# Health check - Hocuspocus responds to HTTP requests on the same port
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:1234/ || exit 1

# Run the server
CMD ["node", "src/index.js"]
