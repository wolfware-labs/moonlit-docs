#!/usr/bin/env bash
# Checks which image users and nginx process UIDs the smoke test accepts as non-root.
# Usage: scripts/smoke-image.test.sh
set -euo pipefail

smoke="$(dirname "$0")/smoke-image.sh"
failed=0

# Stubs for the smoke test, which reads the case from CASE_USER and CASE_UIDS.
docker() {
  case "$1" in
    run) echo 0123456789ab ;;
    port) echo 127.0.0.1:8080 ;;
    top)
      echo 'PID UID COMMAND'
      local pid=1 uid
      for uid in $CASE_UIDS; do
        echo "$((pid++)) $uid nginx"
      done ;;
    inspect)
      case "$*" in
        *ExposedPorts*) echo '{"8080/tcp":{}}' ;;
        *Config.User*) printf '%s\n' "$CASE_USER" ;;
      esac ;;
  esac
}
# curl fails, so an accepted user ends at once with "FAIL: / answers within 10s", the first check
# after the ones under test.
curl() { return 1; }
sleep() { :; }
export -f docker curl sleep

# Every case ends in a failure, so each must exit 1 and print exactly the expected output.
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
exit "$failed"
