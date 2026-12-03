# syntax=docker/dockerfile:1
# Build context is the repository root.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY web/package.json web/package-lock.json web/
RUN npm ci --prefix web
COPY web web
RUN npm run build --prefix web

FROM nginx:1-alpine
COPY web/nginx.conf /etc/nginx/nginx.conf
COPY --from=build /app/web/dist /usr/share/nginx/html
COPY web/docker-entrypoint.sh /docker-entrypoint-unprivileged.sh
RUN chmod 755 /docker-entrypoint-unprivileged.sh && chown -R nginx:nginx /usr/share/nginx/html
USER nginx
EXPOSE 8080
STOPSIGNAL SIGQUIT
ENTRYPOINT ["/docker-entrypoint-unprivileged.sh"]
