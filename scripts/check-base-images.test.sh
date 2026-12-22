#!/usr/bin/env bash
# Checks which base image lines the digest check flags and how it reports read errors.
# Usage: scripts/check-base-images.test.sh
set -euo pipefail

check="$(dirname "$0")/check-base-images.sh"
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
    printf '%s\n' 'FROM node:1@sha256:abc AS build' "$line" > "$file"
  fi

  output="$(bash "$check" "$file" 2>&1)" || actual=$?
  if [[ "$actual" -eq "$expected" ]] && matches_output "$expected" "$line" "$output"; then
    echo "ok: $name"
  else
    printf 'FAIL: %s (expected exit %d, got %d, output %q)\n' "$name" "$expected" "$actual" "$output"
    failed=1
  fi
}

run_case pinned 0 'FROM nginx:1@sha256:abc'
run_case unpinned 1 'FROM nginx:latest'
run_case 'lower case' 1 'from nginx:latest'
run_case indented 1 '  FROM nginx:latest'
run_case tab-separated 1 $'FROM\tnginx:latest'
run_case 'missing file' 2
exit "$failed"
