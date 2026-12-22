#!/usr/bin/env bash
# Checks which base image lines the digest check flags and how it reports read errors.
# Usage: scripts/check-base-images.test.sh
set -euo pipefail

check="$(dirname "$0")/check-base-images.sh"
digest=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failed=0

matches_output() {
  local expected="$1" line="$2" output="$3"
  case "$expected" in
    0) grep -q '^ok:' <<< "$output" ;;
    1) grep -Fxq "2:$line" <<< "$output" && ! grep -q '^1:' <<< "$output" ;;
    2) grep -q '^FAIL: could not read ' <<< "$output" ;;
  esac
}

run_case() {
  local name="$1" expected="$2" line="${3-}"
  local file="$tmp/$name" output actual=0
  if [[ $# -eq 3 ]]; then
    printf '%s\n' "FROM node:1@sha256:$digest AS build" "$line" > "$file"
  fi

  output="$(bash "$check" "$file" 2>&1)" || actual=$?
  if [[ "$actual" -eq "$expected" ]] && matches_output "$expected" "$line" "$output"; then
    echo "ok: $name"
  else
    printf 'FAIL: %s (expected exit %d, got %d, output %q)\n' "$name" "$expected" "$actual" "$output"
    failed=1
  fi
}

run_case pinned 0 "FROM nginx:1@sha256:$digest"
run_case 'platform and alias' 0 "  FrOm --platform=linux/amd64 nginx@sha256:$digest AS final"
run_case 'uppercase hex and CRLF' 0 "FROM nginx@sha256:A${digest:1}"$'\r'
run_case 'not an instruction' 0 'RUN echo FROM nginx:latest'
run_case unpinned 1 'FROM nginx:latest'
run_case 'lower case' 1 'from nginx:latest'
run_case indented 1 '  FROM nginx:latest'
run_case tab-separated 1 $'FROM\tnginx:latest'
run_case 'not a digest' 1 'FROM nginx:1.30.8@not-a-digest'
run_case 'short digest' 1 "FROM nginx@sha256:${digest:1}"
run_case 'long digest' 1 "FROM nginx@sha256:${digest}0"
run_case 'trailing junk' 1 "FROM nginx@sha256:${digest}junk"
run_case 'non-hex digit' 1 "FROM nginx@sha256:${digest:1}z"
run_case 'wrong algorithm' 1 "FROM nginx@sha512:$digest"
run_case 'missing image' 1 "FROM @sha256:$digest"
run_case 'extra separator' 1 "FROM nginx@bad@sha256:$digest"
run_case 'digest in alias' 1 "FROM nginx AS other@sha256:$digest"
run_case 'digest in option' 1 "FROM --platform=other@sha256:$digest nginx"
run_case 'unknown option' 1 "FROM --unknown=image@sha256:$digest nginx"
run_case 'missing file' 2
mkdir "$tmp/directory"
run_case directory 2
exit "$failed"
