#!/usr/bin/env bash
# Checks the base of each stage Docker finds without running the build.
# Reject syntax directives first because BuildKit can pull an external frontend.
# Usage: scripts/check-base-images.sh <Dockerfile>
set -euo pipefail

dockerfile="${1-}"
if [[ ! -f "$dockerfile" || ! -r "$dockerfile" ]]; then
  echo "FAIL: could not read $dockerfile"
  exit 2
fi

frontend_line() {
  local match
  if match="$(LC_ALL=C grep -anioE -m 1 'syntax[[:space:]]*(=|")' < "$dockerfile")"; then
    printf '%s\n' "${match%%:*}"
    return
  elif [[ $? -ne 1 ]]; then
    return 2
  fi

  jq -Rn '
    first(foreach inputs as $text (0; . + 1;
      . as $line
      | $text
      | ltrimstr("\ufeff")
      | select($line != 1 or (startswith("#!") | not))
      | select(test("\\S"))
      | if test("^\\s*\\{") then $line else 0 end
    )) // 0
  ' < "$dockerfile"
}

if ! line="$(frontend_line)"; then
  echo "FAIL: could not read $dockerfile"
  exit 2
elif [[ "$line" != 0 ]]; then
  echo "FAIL: external Dockerfile syntax on line $line"
  exit 2
fi

if ! invalid="$(
  docker buildx build -q --call=targets,format=json - < "$dockerfile" |
    jq -ers '
      def text: type == "string" and length > 0;
      def pinned: test("\\A[a-zA-Z0-9][a-zA-Z0-9._:/-]*@sha256:[0-9a-fA-F]{64}\\z");

      if length != 1 or (.[0].targets | type != "array" or length == 0)
      then error("expected a nonempty list of Dockerfile stages") end
      | reduce .[0].targets[] as $stage ({seen: {}, invalid: []};
          if ($stage.base | text | not) or ($stage | has("name") and (.name | text | not))
          then error("invalid Dockerfile stage") end
          | if $stage.base == "scratch" or .seen[$stage.base | ascii_downcase] or ($stage.base | pinned)
            then .
            else .invalid += ["\($stage.location.ranges[0].start.line // "?"):\($stage.base)"]
            end
          | if $stage.name then .seen[$stage.name | ascii_downcase] = true end
        )
      | .invalid | join("\n")
    '
)"; then
  echo "FAIL: could not read Docker stages in $dockerfile"
  exit 2
fi

if [[ -n "$invalid" ]]; then
  printf '%s\n' "$invalid"
  echo "FAIL: base image without a digest in $dockerfile"
  exit 1
fi
echo "ok: all external base images have a digest"
