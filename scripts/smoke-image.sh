#!/usr/bin/env bash
# Runs the built site image and checks routing, redirects and headers.
# Usage: scripts/smoke-image.sh <image-ref>
set -Eeuo pipefail
trap 'code=$?; [ "$BASH_SUBSHELL" -gt 0 ] || echo "FAIL: line $LINENO ended with status $code" >&2' ERR

image="${1:?usage: smoke-image.sh <image-ref>}"

cid=""
tmp="$(mktemp -d)"
cleanup() {
  [ -z "$cid" ] || docker rm -f "$cid" >/dev/null 2>&1 || true
  rm -rf "$tmp"
}
trap cleanup EXIT

fail() { echo "FAIL: $1"; exit 1; }
ok() { echo "ok: $1"; }
# Docker reads 00 and +0 as root too, so only a plain decimal without a leading zero counts as non-root.
nonroot_uid='[1-9][0-9]*'

# The image's own healthcheck runs every second, start period included, so the health wait below is short.
cid="$(docker run -d --health-interval=1s --health-start-interval=1s -p 127.0.0.1::8080 "$image")" ||
  fail "container starts"
# The container's state and its last log lines, for the failure messages of checks that a dead container fails.
container_state() {
  echo "container $(docker inspect -f '{{.State.Status}}' "$cid" 2>/dev/null || echo gone);" \
    "last log lines: $(docker logs --tail 5 "$cid" 2>&1 | tr '\n' ' ')"
}

# First matches are taken with `sed -n 1p`, which reads to the end. `head -1` closes the pipe at once, and pipefail
# then reports the writer's broken pipe (141) as a failure.
# docker port fails once the container has exited, so a failed call leaves the port empty.
port="$(docker port "$cid" 8080/tcp 2>/dev/null | sed -n 1p | sed 's/.*://')" || port=""
[ -n "$port" ] || fail "the container publishes 8080 ($(container_state))"
base="http://127.0.0.1:$port"

# The UIDs of every nginx process (master and workers) in the container, one per line.
# docker top runs ps on the host, so with no user namespace remap they are the container's UIDs.
nginx_uids() {
  docker top "$cid" -o pid,uid,comm | awk 'NR > 1 && $3 == "nginx" { print $2 }'
}

# docker top fails once the container has exited, so a failed call counts as no process yet.
uids=""
for _ in $(seq 1 20); do
  uids="$(nginx_uids 2>/dev/null)" || uids=""
  [ -z "$uids" ] || break
  sleep 0.5
done
[ -n "$uids" ] ||
  fail "an nginx process runs in the container ($(container_state))"
while read -r uid; do
  [[ "$uid" =~ ^$nonroot_uid$ ]] || fail "nginx runs as a non-root user (got uids: ${uids//$'\n'/ })"
done <<< "$uids"
ok "nginx runs as a non-root user"

# The nginx base image also exposes 80/tcp, and a Dockerfile cannot remove an inherited EXPOSE.
docker inspect -f '{{json .Config.ExposedPorts}}' "$image" | grep -qF '"8080/tcp"' ||
  fail "the image exposes 8080/tcp"
user="$(docker inspect -f '{{.Config.User}}' "$image")"
# A pod's runAsNonRoot can verify only a numeric user; the kubelet refuses to start a named one.
[[ "$user" =~ ^$nonroot_uid(:[0-9]+)?$ ]] || fail "the image sets a numeric non-root user (got '$user')"
ok "the image exposes 8080 and runs as user $user"

ready=""
for _ in $(seq 1 20); do
  if curl -fsS -o /dev/null "$base/" 2>/dev/null; then ready=1; break; fi
  sleep 0.5
done
[ -n "$ready" ] || fail "/ answers within 10s"

# The HEALTHCHECK must target the port nginx listens on.
health=""
for _ in $(seq 1 20); do
  health="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid")"
  [ "$health" != healthy ] || break
  sleep 0.5
done
[ "$health" = healthy ] || fail "the container turns healthy within 10s (last status: $health)"
ok "the healthcheck passes"

# Fetches a path, leaving status in $status, headers in $tmp/h, body in $tmp/b.
get() {
  status="$(curl -sS -D "$tmp/h" -o "$tmp/b" -w '%{http_code}' "$base$1")"
}
header() { grep -i "^$1:" "$tmp/h" | sed -n 1p | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

# The server-level security headers. A location with its own add_header drops them unless it
# repeats every one, so each response checked here must carry the full set.
security_headers() {
  [ "$(header X-Content-Type-Options)" = "nosniff" ] || fail "$1 X-Content-Type-Options"
  [ "$(header X-Frame-Options)" = "SAMEORIGIN" ] || fail "$1 X-Frame-Options"
  [ "$(header X-XSS-Protection)" = "1; mode=block" ] || fail "$1 X-XSS-Protection"
  [ "$(header Referrer-Policy)" = "strict-origin-when-cross-origin" ] || fail "$1 Referrer-Policy"
}

get /
[ "$status" = 200 ] || fail "/ returns 200 (got $status)"
home_title='Moonlit: build and release automation in Rust and WASM'
home_description='A Rust and WebAssembly build and release automation engine. Declare your pipeline in YAML and sandboxed WASM plugins do the rest.'
grep -qF "<title>$home_title</title>" "$tmp/b" || fail "/ has the home page title"
grep -qF "property=\"og:title\" content=\"$home_title\"" "$tmp/b" || fail "/ og:title is the home page title"
grep -qF "name=\"twitter:title\" content=\"$home_title\"" "$tmp/b" || fail "/ twitter:title is the home page title"
grep -qF "name=\"description\" content=\"$home_description\"" "$tmp/b" || fail "/ keeps its description"
ok "/ returns the landing page with its title and description"
security_headers /
ok "/ sends the security headers"
cp "$tmp/b" "$tmp/index.html"

get /guide/installation/
[ "$status" = 200 ] || fail "/guide/installation/ returns 200 (got $status)"
ok "/guide/installation/ returns 200"

# VitePress served pages without a trailing slash.
get /guide/installation
[ "$status" = 301 ] || fail "/guide/installation returns 301 (got $status)"
[ "$(header Location)" = "/guide/installation/" ] || fail "/guide/installation Location (got $(header Location))"
ok "/guide/installation redirects to the folder"

get /plugins/git
[ "$status" = 301 ] || fail "/plugins/git returns 301 (got $status)"
[[ "$(header Location)" == https://registry.moonlit.rs* ]] || fail "/plugins/git goes to the registry (got $(header Location))"
ok "/plugins/* redirects to the registry"

get /sitemap.xml
[ "$status" = 301 ] || fail "/sitemap.xml returns 301 (got $status)"
ok "/sitemap.xml redirects to the sitemap index"
get /sitemap-index.xml
[ "$status" = 200 ] || fail "/sitemap-index.xml returns 200 (got $status)"
ok "/sitemap-index.xml returns 200"

get /versions.json
[ "$status" = 200 ] || fail "/versions.json returns 200 (got $status)"
ok "/versions.json returns 200"

# Share cards are rendered at build time; the page's og:image must point at one that exists.
get /guide/installation/
grep -q 'property="og:image" content="https://moonlit.rs/og/guide/installation.png"' "$tmp/b" ||
  fail "/guide/installation/ links its own share card"
get /og/guide/installation.png
[ "$status" = 200 ] || fail "/og/guide/installation.png returns 200 (got $status)"
[ "$(header Content-Type)" = "image/png" ] || fail "/og/guide/installation.png is a PNG (got $(header Content-Type))"
ok "/guide/installation/ has a share card"

get /no-such-page/
[ "$status" = 404 ] || fail "/no-such-page/ returns 404 (got $status)"
ok "/no-such-page/ returns 404"

css="$(grep -o '/_astro/[^"]*\.css' "$tmp/index.html" | sed -n 1p)" || css=""
[ -n "$css" ] || fail "/ references a /_astro css file"
get "$css"
[ "$status" = 200 ] || fail "$css returns 200 (got $status)"
[ "$(header Cache-Control)" = "public, max-age=31536000, immutable" ] || fail "$css is cached as immutable (got $(header Cache-Control))"
security_headers "$css"
ok "$css is immutable and keeps security headers"
