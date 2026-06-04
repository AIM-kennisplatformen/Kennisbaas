#!/usr/bin/env bash
# PreToolUse(Bash) guard.
#
# Blocks `docker compose down -v` / `--volumes`, which removes the typedb-data
# volume and PERMANENTLY deletes every persisted team and knowledge graph.
# (This bit us once already.) Plain `docker compose down` is allowed.
#
# Reads the hook payload as JSON on stdin and denies via the PreToolUse
# permissionDecision protocol.
set -euo pipefail

payload="$(cat)"

cmd="$(printf '%s' "$payload" | python3 -c 'import sys,json; print(json.load(sys.stdin).get("tool_input",{}).get("command",""))' 2>/dev/null || true)"

if printf '%s' "$cmd" | grep -Eq 'docker[[:space:]]+compose([[:space:]].*)?[[:space:]]down' \
   && printf '%s' "$cmd" | grep -Eq '(^|[[:space:]])(-v|--volumes)([[:space:]]|$)'; then
  cat <<'JSON'
{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"Blocked: `docker compose down -v` removes the typedb-data volume and PERMANENTLY deletes all persisted teams/graphs. Use `docker compose down` (no -v) to stop without wiping data. If you truly intend to wipe (e.g. for a clean e2e baseline), run it in a `!` shell yourself or temporarily disable .claude/hooks/guard-destructive-docker.sh."}}}
JSON
  exit 0
fi

exit 0
