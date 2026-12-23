#!/usr/bin/env bash
# Checks Dockerfile stages and errors from the tools that read them.
# Usage: scripts/check-base-images.test.sh
set -euo pipefail

check="$(dirname "$0")/check-base-images.sh"
digest=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
failed=0

matches_output() {
  local expected="$1" diagnostic="$2" output="$3"
  case "$expected" in
    0) grep -q '^ok:' <<< "$output" ;;
    1) [[ "$output" == "$diagnostic"$'\nFAIL:'* ]] ;;
    2)
      if [[ -n "$diagnostic" ]]; then
        [[ "$output" == "$diagnostic" ]]
      else
        [[ "$output" == *'FAIL: could not read '* ]]
      fi ;;
  esac
}

run_case() {
  local name="$1" expected="$2" diagnostic="${4-}"
  local file="$tmp/$name" output actual=0
  if [[ $# -ge 3 ]]; then
    printf '%s%s' "$3" "${ending-$'\n'}" > "$file"
  fi

  output="$(bash "$check" "$file" 2>&1)" || actual=$?
  if [[ "$actual" -eq "$expected" ]] && matches_output "$expected" "$diagnostic" "$output"; then
    echo "ok: $name"
  else
    printf 'FAIL: %s (expected exit %d, got %d, output %q)\n' "$name" "$expected" "$actual" "$output"
    failed=1
  fi
}

run_case pinned 0 "FROM nginx:1@sha256:$digest"
run_case 'platform and alias' 0 "  FrOm --platform=linux/amd64 nginx@sha256:$digest AS final"
run_case 'uppercase hex and CRLF' 0 "FROM nginx@sha256:A${digest:1}"$'\r'
run_case 'not an instruction' 0 $'FROM scratch\nRUN echo FROM nginx:latest'
run_case unpinned 1 'FROM nginx:latest' '1:nginx:latest'
run_case 'lower case' 1 'from nginx:latest' '1:nginx:latest'
run_case indented 1 '  FROM nginx:latest' '1:nginx:latest'
run_case tab-separated 1 $'FROM\tnginx:latest' '1:nginx:latest'

reject_base() {
  run_case "$1" 1 "FROM $2" "1:$2"
}

reject_base 'not a digest' 'nginx:1.30.8@not-a-digest'
reject_base 'short digest' "nginx@sha256:${digest:1}"
reject_base 'long digest' "nginx@sha256:${digest}0"
reject_base 'trailing junk' "nginx@sha256:${digest}junk"
reject_base 'non-hex digit' "nginx@sha256:${digest:1}z"
reject_base 'wrong algorithm' "nginx@sha512:$digest"
reject_base 'missing image' "@sha256:$digest"
reject_base 'extra separator' "nginx@bad@sha256:$digest"
run_case 'digest in alias' 2 "FROM nginx AS other@sha256:$digest"
run_case 'digest in option' 1 "FROM --platform=other@sha256:$digest nginx" '1:nginx'
run_case 'unknown option' 2 "FROM --unknown=image@sha256:$digest nginx"
run_case 'missing file' 2
mkdir "$tmp/directory"
run_case directory 2
run_case 'UTF-8 BOM' 1 $'\xef\xbb\xbfFROM nginx' '1:nginx'
run_case 'nonbreaking space' 1 $'\xc2\xa0FROM nginx' '1:nginx'
run_case 'em space' 1 $'\xe2\x80\x83FROM nginx' '1:nginx'
run_case 'split keyword' 1 $'FR\\\nOM nginx' '1:nginx'
run_case 'ARG base' 1 $'ARG BASE=scratch\nFROM ${BASE}' '2:${BASE}'
reject_base 'ARG in pinned base' "\$BASE@sha256:$digest"
run_case 'earlier stage' 0 $'FROM scratch AS Build\nFROM Build'
run_case 'forward reference' 1 $'FROM later\nFROM scratch AS later' '1:later'
run_case 'self reference' 1 'FROM build AS build' '1:build'
run_case 'unnamed middle stage' 1 $'FROM scratch\nFROM nginx\nFROM scratch' '2:nginx'
run_case 'multiple unpinned stages' 1 $'FROM nginx\nFROM scratch\nFROM node' $'1:nginx\n3:node'
run_case scratch 0 'FROM scratch'
run_case heredoc 0 $'FROM scratch\nRUN <<EOF\nFROM nginx\nEOF'
run_case 'JSON in heredoc' 0 $'FROM scratch\nCOPY <<EOF /data.json\n{"name":"example"}\nEOF'
run_case 'continued RUN' 0 $'FROM scratch\nRUN echo \\\nFROM nginx'
run_case 'no stages' 2 'ARG BASE=scratch'

docker() {
  echo 'Docker called' >&2
  printf '%s' "$response"
  return "$docker_exit"
}
export -f docker
export response='{"targets":[{"base":"scratch"}]}' docker_exit=0
reject_frontend() {
  run_case "$1" 2 "$2" "FAIL: external Dockerfile syntax on line $3"
}

reject_frontend 'syntax directive' '# syntax=example' 1
reject_frontend 'slash syntax' '//syntax=example' 1
reject_frontend 'JSON syntax' '{"syntax":"example"}' 1
reject_frontend 'syntax directive with BOM' $'\xef\xbb\xbf# syntax=example' 1
reject_frontend 'slash syntax with BOM' $'\xef\xbb\xbf//syntax=example' 1
reject_frontend 'JSON syntax with BOM' $'\xef\xbb\xbf{"syntax":"example"}' 1
reject_frontend 'syntax in comment' $'FROM scratch\n# SYNTAX \t= example' 2
reject_frontend 'leading JSON object' '{"name":"example"}' 1
reject_frontend 'leading JSON after BOM' $'\xef\xbb\xbf  {}' 1
reject_frontend 'leading JSON after shebang' $'#!/bin/example\n  {}' 2
reject_frontend 'JSON after BOM, shebang and whitespace' $'\xef\xbb\xbf#!/bin/example\r\n \r\n\t{}' 3

ending='' reject_frontend 'escaped JSON key without final newline' '{"synt\u0061x":"example"}' 1
ending='' reject_frontend 'third line without final newline' $'#!/bin/example\n\n{}' 3

response='' run_case 'empty output' 2 'FROM scratch'
response='{' run_case 'invalid JSON' 2 'FROM scratch'
response='{"targets":[]}' run_case 'empty targets' 2 'FROM scratch'
response='{"targets":[{}]}' run_case 'missing base' 2 'FROM scratch'
docker_exit=1 run_case 'Docker failure with output' 2 'FROM scratch'
response="$response$response" run_case 'multiple responses' 2 'FROM scratch'
jq() { return 1; }
export -f jq
run_case 'jq failure' 2 'FROM scratch'
exit "$failed"
