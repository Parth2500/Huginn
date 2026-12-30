FROM node:24-alpine AS development
WORKDIR /huginn/web
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm at the version in the packageManager field of package.json.
RUN npm install --global "$(node -p 'require("./package.json").packageManager')"
RUN pnpm install --frozen-lockfile
COPY . .
EXPOSE 4200

FROM development AS build
RUN pnpm run build
# For nginx's gzip_static. The encryption library (.wasm) goes from 7.5 MB to 3.
RUN find dist/huginn/browser -type f \( -name '*.js' -o -name '*.wasm' -o -name '*.css' -o -name '*.html' -o -name '*.svg' -o -name '*.webmanifest' \) -exec gzip -9 -k {} +

# Static files only; serve them from any web server or CDN behind the API's reverse proxy.
FROM docker.io/library/nginx:alpine AS production
COPY --from=build /huginn/web/dist/huginn/browser /usr/share/nginx/html
# A template, so the image fills in the container's own DNS server.
ENV NGINX_ENTRYPOINT_LOCAL_RESOLVERS=1
COPY nginx.conf /etc/nginx/templates/default.conf.template
EXPOSE 80
