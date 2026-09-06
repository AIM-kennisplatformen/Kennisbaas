# Hocuspocus Server Dockerfile
# Phase 1: Minimal Y.js collaboration server

FROM node:22-alpine

WORKDIR /app

# Copy package files first for better caching
COPY hocuspocus-server/package.json hocuspocus-server/package-lock.json* ./

# Install dependencies
RUN npm ci --only=production

# Copy source code
COPY hocuspocus-server/src/ ./src/

# Copy shared seed data so ../../knowledge-graph/<schema>-seed-data.json resolves
# from /app/src/index.js inside the container.
COPY knowledge-graph/music-seed-data.json /knowledge-graph/music-seed-data.json
COPY knowledge-graph/culinary-seed-data.json /knowledge-graph/culinary-seed-data.json
COPY knowledge-graph/demand-seed-data.json /knowledge-graph/demand-seed-data.json

# Expose the WebSocket and health-check ports
EXPOSE 1234 1235

# Environment variables
ENV PORT=1234
ENV HEALTH_PORT=1235
ENV NODE_ENV=production

# Health check
HEALTHCHECK --interval=30s --timeout=10s --start-period=5s --retries=3 \
  CMD wget --no-verbose --tries=1 --spider http://localhost:1235/health || exit 1

# Run the server
CMD ["node", "src/index.js"]
