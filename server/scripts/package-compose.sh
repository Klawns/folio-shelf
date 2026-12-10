#!/bin/sh
set -eu

image=${1:?Pass the published server image and digest}
output=${2:?Pass the output tar.gz path}
if ! printf '%s\n' "$image" | grep -Eq '^ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}$'; then
    echo "Expected a GHCR image pinned by digest." >&2
    exit 1
fi

cd "$(dirname "$0")/../.."
staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/docs" "$staging/server/scripts"
cp .env.example LICENSE "$staging/"
cp docs/server-setup.md docs/configuration.md "$staging/docs/"
cp server/scripts/instalar-biblioteca.py server/scripts/configurar-biblioteca.py \
    server/scripts/update-compose.sh "$staging/server/scripts/"
cp server/folio-shelf-update.service server/folio-shelf-update.timer "$staging/server/"
sed -E "s~ghcr\.io/[a-z0-9._/-]+@sha256:[a-f0-9]{64}~$image~" docker-compose.yml |
    sed '/# Public multi-platform image for /d' > "$staging/docker-compose.yml"
grep -Fq "$image" "$staging/docker-compose.yml"
tar -czf "$output" -C "$staging" .
