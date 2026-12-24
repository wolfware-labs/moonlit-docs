#!/usr/bin/env bash
# Checks which image users and nginx process UIDs the smoke test accepts as non-root, and that it reads
# the first of many matches without failing.
# Usage: scripts/smoke-image.test.sh
set -euo pipefail

smoke="$(dirname "$0")/smoke-image.sh"
failed=0
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Stubs for the smoke test, which reads the case from CASE_USER, CASE_UIDS and CASE_PORTS (a file of docker
# port lines, one published port when unset).
docker() {
  case "$1" in
    run) echo 0123456789ab ;;
    port)
      if [ -n "${CASE_PORTS:-}" ]; then cat "$CASE_PORTS"; else echo 127.0.0.1:49152; fi ;;
    top)
      echo 'PID UID COMMAND'
      local pid=1 uid
      for uid in $CASE_UIDS; do
        echo "$((pid++)) $uid nginx"
      done ;;
    inspect)
      case "$*" in
        *ExposedPorts*) echo '{"8080/tcp":{}}' ;;
        *Config.User*)
          # CASE_INSPECT_STATUS is the status the image user call fails with, unset for a call that works.
          [ -z "${CASE_INSPECT_STATUS:-}" ] || return "$CASE_INSPECT_STATUS"
          printf '%s\n' "$CASE_USER" ;;
        *State.Health*) echo healthy ;;
      esac ;;
  esac
}
# curl fails unless CASE_PAGE is set, so an accepted user ends at once with "FAIL: / answers within 10s",
# the first check after the ones under test. With CASE_PAGE it answers for a whole site on port 49152, every
# page with that file as its body, and fails for any other port.
curl() {
  [ -n "${CASE_PAGE:-}" ] || return 1
  local headers="" body="" url="" path status=200 type=text/html cache=no-cache location=""
  while [ "$#" -gt 0 ]; do
    case "$1" in
      -D) headers="$2"; shift ;;
      -o) body="$2"; shift ;;
      -w) shift ;;
      -*) ;;
      *) url="$1" ;;
    esac
    shift
  done
  [[ "$url" == http://127.0.0.1:49152/* ]] || return 1
  [ -n "$headers" ] || return 0
  # CASE_GET_STATUS is the status a page request fails with, after the readiness call, unset for one that works.
  [ -z "${CASE_GET_STATUS:-}" ] || return "$CASE_GET_STATUS"
  path="/${url#http://*/}"
  case "$path" in
    /guide/installation) status=301 location=/guide/installation/ ;;
    /plugins/git) status=301 location=https://registry.moonlit.rs/ ;;
    /sitemap.xml) status=301 location=/sitemap-index.xml ;;
    /no-such-page/) status=404 ;;
    /_astro/*) cache='public, max-age=31536000, immutable' ;;
    *.png) type=image/png ;;
  esac
  # X-Frame-Options is sent twice, and the first value must win.
  printf '%s\r\n' "HTTP/1.1 $status" "Content-Type: $type" "Cache-Control: $cache" "Location: $location" \
    'X-Content-Type-Options: nosniff' 'X-Frame-Options: SAMEORIGIN' 'X-XSS-Protection: 1; mode=block' \
    'Referrer-Policy: strict-origin-when-cross-origin' 'X-Frame-Options: DENY' >"$headers"
  cp "$CASE_PAGE" "$body"
  printf '%s' "$status"
}
sleep() { :; }
export -f docker curl sleep

# Every user and UID case ends in a failure, so each must exit 1 and print exactly the expected output.
run_case() {
  local name="$1" user="$2" uids="$3" expected="$4" output actual=0
  output="$(CASE_USER="$user" CASE_UIDS="$uids" bash "$smoke" image 2>&1)" || actual=$?
  if [[ "$actual" -eq 1 && "$output" == "$expected" ]]; then
    echo "ok: $name"
  else
    printf 'FAIL: %s (expected exit 1, got %d, output %q)\n' "$name" "$actual" "$output"
    failed=1
  fi
}

accept_user() {
  run_case "accepts user '$1'" "$1" 101 "ok: nginx runs as a non-root user
ok: the image exposes 8080 and runs as user $1
FAIL: / answers within 10s"
}

reject_user() {
  run_case "rejects user '$1'" "$1" 101 "ok: nginx runs as a non-root user
FAIL: the image sets a numeric non-root user (got '$1')"
}

reject_uids() {
  run_case "rejects process UIDs '$1'" 101 "$1" "FAIL: nginx runs as a non-root user (got uids: $1)"
}

accept_user 101
accept_user 101:101
accept_user 101:0
accept_user 10

reject_user ''
reject_user 0
reject_user 0:101
reject_user 00
reject_user 000:101
reject_user +0
reject_user -0
reject_user 0x0
reject_user 0101
reject_user :
reject_user :101
reject_user 101:
reject_user 101:101:101
reject_user root
reject_user root:101
reject_user nginx
reject_user 101:nginx

reject_uids 0
reject_uids '101 0'
reject_uids '0 101'
reject_uids 00
reject_uids 0101
reject_uids 101x
reject_uids nginx

# The home page with as many style sheet links as asked, holding what the checks look for.
page() {
  local title='Moonlit: build and release automation in Rust and WASM' i
  echo "<title>$title</title>"
  echo "<meta property=\"og:title\" content=\"$title\">"
  echo "<meta name=\"twitter:title\" content=\"$title\">"
  echo '<meta name="description" content="A Rust and WebAssembly build and release automation engine. Declare your pipeline in YAML and sandboxed WASM plugins do the rest.">'
  echo '<meta property="og:image" content="https://moonlit.rs/og/guide/installation.png">'
  for ((i = 0; i < $1; i++)); do echo "<link href=\"/_astro/$i.css\">"; done
}

# A run against the whole site must exit 0 and reach the last check, on the first style sheet.
pass_case() {
  local name="$1" page="$2" ports="$3" output actual=0
  output="$(CASE_USER=101 CASE_UIDS=101 CASE_PAGE="$page" CASE_PORTS="$ports" bash "$smoke" image 2>&1)" || actual=$?
  if [[ "$actual" -eq 0 && "$output" != *"FAIL: line"* && "$output" == *"ok: /_astro/0.css is immutable and keeps security headers" ]]; then
    echo "ok: $name"
  else
    printf 'FAIL: %s (expected exit 0, got %d, output %q)\n' "$name" "$actual" "$output"
    failed=1
  fi
}

# Enough matches to fill a pipe several times over, so a reader that stops at the first one breaks the pipe.
many=20000
page 1 >"$tmp/page"
page "$many" >"$tmp/links"
{
  echo 127.0.0.1:49152
  for ((i = 1; i < many; i++)); do echo 127.0.0.1:49153; done
} >"$tmp/ports"

# A run whose check finds nothing must exit 1 and say which check failed on its last line.
fail_case() {
  local name="$1" page="$2" expected="$3" ports="${4:-}" output actual=0
  output="$(CASE_USER=101 CASE_UIDS=101 CASE_PAGE="$page" CASE_PORTS="$ports" bash "$smoke" image 2>&1)" || actual=$?
  if [[ "$actual" -eq 1 && "${output##*$'\n'}" == "$expected" ]]; then
    echo "ok: $name"
  else
    printf 'FAIL: %s (expected exit 1, got %d, output %q)\n' "$name" "$actual" "$output"
    failed=1
  fi
}

# A failure that no check handles still ends with one FAIL line. $2 names the stub setting that makes a call
# fail, and $3 is the status it fails with.
unhandled_case() {
  local name="$1" setting="$2" code="$3" output lines actual=0
  output="$(env "$setting=$code" CASE_USER=101 CASE_UIDS=101 CASE_PAGE="$tmp/page" bash "$smoke" image 2>&1)" || actual=$?
  lines="$(grep '^FAIL' <<<"$output")" || lines=""
  if [[ "$actual" -eq "$code" && "$lines" =~ ^"FAIL: line "[0-9]+" ended with status $code"$ ]]; then
    echo "ok: $name"
  else
    printf 'FAIL: %s (expected exit %d, got %d, output %q)\n' "$name" "$code" "$actual" "$output"
    failed=1
  fi
}

unhandled_case 'prints one FAIL line when curl fails on a page' CASE_GET_STATUS 52
unhandled_case 'prints one FAIL line when docker inspect fails on the image user' CASE_INSPECT_STATUS 126

# Run with no image, the script stops at bash's usage message, not at the catch-all.
output="$(bash "$smoke" 2>&1 >/dev/null)" && actual=0 || actual=$?
if [[ "$actual" -eq 1 && "$output" == *'usage: smoke-image.sh <image-ref>'* && "$output" != *'FAIL: line'* ]]; then
  echo 'ok: prints the usage error when no image is given'
else
  printf 'FAIL: prints the usage error when no image is given (got %d, output %q)\n' "$actual" "$output"
  failed=1
fi

page 0 >"$tmp/no-css"
fail_case 'says when the home page has no style sheet' "$tmp/no-css" 'FAIL: / references a /_astro css file'
# A ports file that does not exist makes the docker port stub fail.
fail_case 'says when docker port fails' "$tmp/page" 'FAIL: the container publishes 8080 (container ; last log lines: )' \
  "$tmp/no-such-file"

pass_case 'passes a container that serves every page' "$tmp/page" ''
pass_case 'takes the first of many style sheets' "$tmp/links" ''
pass_case 'takes the first of many published ports' "$tmp/page" "$tmp/ports"
exit "$failed"
