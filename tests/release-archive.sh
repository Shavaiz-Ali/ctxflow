#!/usr/bin/env bash
set -euo pipefail

verify="$PWD/scripts/verify-release-archive.sh"
# Exercise the validator and pin the workflow's actual npm argument.
grep -Fq 'node scripts/finalize-beta.ts' .github/workflows/release.yml
grep -Fq '"./prepared/"' scripts/finalize-beta.ts
grep -Eq '"publish",[[:space:]]*$|"publish",[[:space:]]*archive' scripts/finalize-beta.ts
fixture=$(mktemp -d)
trap 'rm -rf -- "$fixture"' EXIT
cd "$fixture"
mkdir -p prepared package
printf '%s\n' '{"name":"ctxflow-path-fixture","version":"1.0.0"}' > package/package.json
tar -czf prepared/candidate.tgz package
printf '%s\n' 'not a tarball' > prepared/corrupt.tgz
mkdir prepared/directory.tgz

bash "$verify" ./prepared/candidate.tgz
for path in prepared/candidate.tgz ./prepared/missing.tgz ./prepared/corrupt.tgz ./prepared/directory.tgz; do
  if bash "$verify" "$path" >/dev/null 2>&1; then
    echo "Invalid publish path was accepted: $path" >&2
    exit 1
  fi
done
