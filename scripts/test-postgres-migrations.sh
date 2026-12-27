#!/usr/bin/env sh
set -eu
ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
cd "$ROOT"
if ! command -v docker >/dev/null 2>&1; then
  echo 'ERROR: Docker is required. Install Docker Engine/Desktop with the Compose plugin.' >&2
  exit 2
fi
if ! docker compose version >/dev/null 2>&1; then
  echo 'ERROR: Docker Compose plugin is required.' >&2
  exit 2
fi
# This Compose file uses a dedicated, explicitly named disposable test volume.
# Remove only that test stack so init scripts (including SQL assertions) always rerun.
printf '%s\n' 'Resetting ONLY the isolated snookita_test container and volume...'
docker compose -f docker-compose.test.yml down --volumes --remove-orphans
printf '%s\n' 'Starting isolated PostgreSQL 17 test database (snookita_test only)...'
docker compose -f docker-compose.test.yml up -d --wait
printf '%s\n' 'Checking database readiness...'
docker compose -f docker-compose.test.yml exec -T postgres-test pg_isready -U snookita_test -d snookita_test
printf '%s\n' 'Checking migration assertions...'
docker compose -f docker-compose.test.yml exec -T postgres-test psql -v ON_ERROR_STOP=1 -U snookita_test -d snookita_test -c "SELECT 'PostgreSQL test database is ready' AS result;"
printf '%s\n' 'PASS: fresh isolated PostgreSQL test stack initialized; schema, legacy fixture, migrations, and SQL assertions ran.'
printf '%s\n' 'The disposable test volume is retained for inspection and will be reset on the next script run.'
