#!/bin/sh
set -eu

compose_dir=${LIBRARY_COMPOSE_DIR:?Set LIBRARY_COMPOSE_DIR to the server Compose directory}
service=obsidian-library

cd "$compose_dir"
exec 9>/run/lock/folio-shelf-update.lock
if ! flock -n 9; then
    echo "Another Folio Shelf update is already running."
    exit 0
fi

old_container=$(docker compose ps -q "$service" | head -n 1)
old_image=
if [ -n "$old_container" ]; then
    old_image=$(docker inspect --format '{{.Image}}' "$old_container")
fi

if ! docker compose pull "$service"; then
    echo "Could not pull the update. The running container was left in place." >&2
    exit 1
fi

if docker compose up -d --wait --wait-timeout 300 "$service"; then
    echo "Folio Shelf server is updated and healthy."
    exit 0
fi

echo "Folio Shelf update failed; restoring the previous image." >&2
if [ -z "$old_image" ]; then
    echo "No previous container image is available for rollback." >&2
    exit 1
fi

rollback_image="folio-shelf-rollback:${old_image#sha256:}"
docker image tag "$old_image" "$rollback_image"
LIBRARY_IMAGE="$rollback_image" docker compose up -d --force-recreate --pull never --wait --wait-timeout 300 "$service"
echo "Previous Folio Shelf image restored." >&2
exit 1
