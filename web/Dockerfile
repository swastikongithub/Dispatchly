# The web app, served by Caddy, which is also the way in to the API (PLAN.md §9). See Caddyfile.
#   docker build web
FROM node:24-slim AS build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM caddy:2.11-alpine
COPY Caddyfile /etc/caddy/Caddyfile
COPY --from=build /web/dist/dispatchly/browser /srv
