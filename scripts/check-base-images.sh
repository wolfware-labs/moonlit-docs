#!/usr/bin/env bash
# Reports base images without a full SHA-256 digest.
# Usage: scripts/check-base-images.sh <Dockerfile>
set -euo pipefail

dockerfile="${1:?usage: check-base-images.sh <Dockerfile>}"
if [[ -d "$dockerfile" ]] || ! invalid="$(LC_ALL=C awk -F '[[:space:]]+' '
  {
    line = $0
    sub(/^[[:space:]]+/, "")
  }
  tolower($1) == "from" {
    image = $2 ~ /^--platform=.+$/ ? $3 : $2
    if (split(image, pin, /@sha256:/) != 2 || pin[1] !~ /^[^@-][^@]*$/ ||
        length(pin[2]) != 64 || pin[2] !~ /^[[:xdigit:]]+$/)
      print NR ":" line
  }
' < "$dockerfile")"; then
  echo "FAIL: could not read $dockerfile"
  exit 2
fi

if [[ -n "$invalid" ]]; then
  printf '%s\n' "$invalid"
  echo "FAIL: base image without a digest in $dockerfile"
  exit 1
fi
echo "ok: all base images have a digest"
