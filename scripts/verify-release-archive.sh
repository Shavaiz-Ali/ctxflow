#!/usr/bin/env bash
set -euo pipefail

archive=${1-}
# npm treats an unprefixed owner/file argument as GitHub shorthand.
if [[ "$archive" != ./*.tgz || ! -f "$archive" || -L "$archive" || ! -s "$archive" ]]; then
  echo 'Expected an explicit ./ path to a nonempty local .tgz file.' >&2
  exit 1
fi

if ! tar -tzf "$archive" >/dev/null; then
  echo 'The local .tgz could not be read as an archive.' >&2
  exit 1
fi
