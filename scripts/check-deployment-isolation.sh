#!/usr/bin/env bash
#
# Post-deploy smoke check: is this host serving exactly one of this stack?
#
# Two deployments of this stack on one Docker host share the external
# `dokploy-network`, where Compose registers every service under its plain
# service name. Both then answer to `backend`, Docker's DNS alternates between
# them per lookup, and rooms load from one database and 404 against the other.
# The graph breaks and heals on its own, which reads as flakiness — this script
# is what turns that into a named finding in twenty seconds.
#
# Read-only: it inspects and resolves, it never starts, stops or changes
# anything. Safe to run against production.
#
# Usage (on the Docker host):
#   ./scripts/check-deployment-isolation.sh
# Or remotely:
#   ssh <host> 'bash -s' < scripts/check-deployment-isolation.sh
#
# Exit code 0 = isolated, 1 = a collision that will break the app intermittently.

set -uo pipefail

DOCKER="docker"
if ! docker ps >/dev/null 2>&1 && sudo -n true 2>/dev/null; then
  DOCKER="sudo docker"
fi

if ! $DOCKER ps >/dev/null 2>&1; then
  echo "FAIL  cannot reach the Docker daemon (need docker group membership or sudo)"
  exit 1
fi

# Stacks are recognised by their compose project, not by a hardcoded name, so a
# renamed or freshly cloned deployment is still counted.
mapfile -t PROJECTS < <(
  $DOCKER ps --format '{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.service"}}' \
    | awk -F'\t' '$2 == "hocuspocus" && $1 != "" { print $1 }' | sort -u
)

failures=0

echo "== deployments of this stack on this host =="
if [ "${#PROJECTS[@]}" -eq 0 ]; then
  echo "none found (no container with compose service 'hocuspocus')"
  exit 1
fi
printf '  %s\n' "${PROJECTS[@]}"
if [ "${#PROJECTS[@]}" -gt 1 ]; then
  echo "FAIL  ${#PROJECTS[@]} deployments are running. They share service names on the"
  echo "      shared network, so requests between services land in either stack at random."
  failures=$((failures + 1))
else
  echo "OK    exactly one deployment"
fi

echo
echo "== does any service name point at more than one container? =="
# Deliberately not a DNS lookup: Docker's resolver round-robins and hands back a
# single, different address per query, so `getent` reports one address and looks
# healthy even while the collision is live. The network's alias table is the
# deterministic source — it is what DNS answers *from*.
alias_table=$(
  for name in $($DOCKER ps --format '{{.Names}}'); do
    $DOCKER inspect "$name" --format \
      '{{$n := .Name}}{{range $net, $conf := .NetworkSettings.Networks}}{{range $conf.Aliases}}{{$net}}|{{.}}|{{$n}}
{{end}}{{end}}' 2>/dev/null
  done | sed 's#|/#|#' | grep -v '^$' | sort -u
)
duplicate_keys=$(printf '%s\n' "$alias_table" | cut -d'|' -f1,2 | uniq -d)

if [ -n "$duplicate_keys" ]; then
  echo "FAIL  these names resolve to several containers, so every internal call is a coin flip:"
  while IFS= read -r key; do
    [ -z "$key" ] && continue
    printf '%s\n' "$alias_table" | grep -F "$key|" \
      | awk -F'|' '{ printf "        %-12s on %-18s -> %s\n", $2, $1, $3 }'
  done <<< "$duplicate_keys"
  failures=$((failures + 1))
else
  echo "OK    every service name points at one container"
fi

echo
echo "== what does each hocuspocus actually call? =="
for project in "${PROJECTS[@]}"; do
  container=$($DOCKER ps --format '{{.Names}}\t{{.Label "com.docker.compose.project"}}\t{{.Label "com.docker.compose.service"}}' \
    | awk -F'\t' -v p="$project" '$2 == p && $3 == "hocuspocus" { print $1; exit }')
  [ -z "$container" ] && continue
  backend_url=$($DOCKER inspect "$container" --format '{{range .Config.Env}}{{println .}}{{end}}' \
    | sed -n 's/^BACKEND_URL=//p')
  echo "  $project -> BACKEND_URL=${backend_url:-<unset>}"
done

echo
echo "== is any public hostname claimed by more than one deployment? =="
duplicates=$($DOCKER ps --format '{{.Names}}' | while read -r name; do
  $DOCKER inspect "$name" --format '{{json .Config.Labels}}' 2>/dev/null \
    | tr ',' '\n' | grep -o 'Host(`[^`]*`)' | sed 's/.*Host(`\(.*\)`)/\1/' | sort -u \
    | while read -r host; do printf '%s\t%s\n' "$host" "$name"; done
done | sort | awk -F'\t' '{ if ($1 == prev) { print $1 } ; prev = $1 }' | sort -u)

if [ -n "$duplicates" ]; then
  echo "FAIL  these hostnames are served by more than one container:"
  printf '        %s\n' $duplicates
  echo "      Traefik picks one of them; which one can change on any config reload."
  failures=$((failures + 1))
else
  echo "OK    every hostname is claimed once"
fi

echo
if [ "$failures" -eq 0 ]; then
  echo "PASS  this host serves one isolated deployment"
  exit 0
fi
echo "FAIL  $failures problem(s) found — the app will work intermittently until they are resolved"
exit 1
