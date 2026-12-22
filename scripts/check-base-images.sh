#!/usr/bin/env bash
# Reports base images without a digest.
# Usage: scripts/check-base-images.sh <Dockerfile>
set -euo pipefail

dockerfile="${1:?usage: check-base-images.sh <Dockerfile>}"
result=0
# Instructions are case-insensitive and may be indented, so the match is too.
grep -niE '^[[:space:]]*FROM[[:space:]]+[^@]+$' -- "$dockerfile" || result=$?
case "$result" in
  0) echo "FAIL: base image without a digest in $dockerfile"; exit 1 ;;
  1) echo "ok: all base images have a digest" ;;
  *) echo "FAIL: could not read $dockerfile"; exit 2 ;;
esac
