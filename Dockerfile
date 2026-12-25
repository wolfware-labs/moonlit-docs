FROM node:24.24.0-alpine@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f AS build

WORKDIR /app

RUN apk upgrade --no-cache && \
    apk add --no-cache git

COPY package*.json ./
RUN npm ci --no-fund --no-audit

COPY . .
RUN npm run build

FROM nginx:1.30.9-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce

# nginx runs as UID 101, so it needs no `user` line, and its pid file goes where that user can write.
RUN apk upgrade --no-cache && \
    sed -i '/^[[:space:]]*user[[:space:]]/d' /etc/nginx/nginx.conf && \
    ! grep -q '^[[:space:]]*user[[:space:]]' /etc/nginx/nginx.conf && \
    sed -i 's,^pid .*,pid /tmp/nginx.pid;,' /etc/nginx/nginx.conf && \
    grep -qx 'pid /tmp/nginx.pid;' /etc/nginx/nginx.conf && \
    [ "$(grep -c '^[[:space:]]*pid[[:space:]]' /etc/nginx/nginx.conf)" -eq 1 ]

COPY --from=build /app/dist /app
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO /dev/null http://127.0.0.1:8080/ || exit 1

RUN printf '#!/bin/sh\necho "Starting Moonlit documentation server..."\nexec nginx -g "daemon off;"\n' > /docker-entrypoint.sh && \
    chmod +x /docker-entrypoint.sh

# A numeric UID, so a pod's runAsNonRoot can verify it.
USER 101

ENTRYPOINT ["/docker-entrypoint.sh"]
