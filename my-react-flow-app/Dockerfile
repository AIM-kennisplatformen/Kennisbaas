FROM node:20-alpine AS development

WORKDIR /app

# Install dependencies first for better layer caching.
COPY package.json package-lock.json* ./
COPY patches ./patches
RUN npm ci

# Copy the app so the image can also run without bind mounts.
COPY . .

EXPOSE 5173

CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0", "--port", "5173"]

FROM development AS build

# Vite substitutes public configuration at build time, not container startup.
ARG VITE_APP_MODE=demo
ARG VITE_BACKEND_URL
ARG VITE_HOCUSPOCUS_URL
ARG VITE_HOCUSPOCUS_STATUS_URL
ARG VITE_OFFLINE_EDIT_GRACE_MS=120000
RUN test -n "$VITE_BACKEND_URL" \
    && test -n "$VITE_HOCUSPOCUS_URL" \
    && test -n "$VITE_HOCUSPOCUS_STATUS_URL" \
    && npm run build

FROM nginx:stable-alpine AS production

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

EXPOSE 5173
CMD ["nginx", "-g", "daemon off;"]
