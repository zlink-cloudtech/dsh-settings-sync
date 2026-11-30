#!/usr/bin/env bash
# Two-device lab for the settings-sync plugin.
#
# Boots two isolated DSH homes (never touches $HOME/.dsh) against one local bare
# git remote, then exercises upload, download+apply, the composition result, the
# credential refusal, and the drift confirmation.
#
#   scripts/lab-e2e.sh              run every check and tear down
#   scripts/lab-e2e.sh --keep       leave both instances running for GUI checks
#   scripts/lab-e2e.sh --dir DIR    use DIR instead of $TMPDIR/dsh-sync-lab
#
# Exit code 0 means every check passed.
set -uo pipefail

KEEP=0
LAB="${TMPDIR:-/tmp}/dsh-sync-lab"
while [ $# -gt 0 ]; do
  case "$1" in
    --keep) KEEP=1; shift ;;
    --dir) LAB="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

REPO="$(cd "$(dirname "$0")/.." && pwd)"
PORT_A="${PORT_A:-3099}"
PORT_B="${PORT_B:-3100}"
DSH_BIN="${DSH_BIN:-dsh}"
PASS=0
FAIL=0

say() { printf '\n=== %s ===\n' "$*"; }
ok() { PASS=$((PASS + 1)); printf '  PASS  %s\n' "$*"; }
bad() { FAIL=$((FAIL + 1)); printf '  FAIL  %s\n' "$*"; }
check() { if eval "$2"; then ok "$1"; else bad "$1"; fi; }

api() { # api <port> <method> [json-params]
  curl -sf -X POST "http://127.0.0.1:$1/settings-sync/api" \
    -H 'content-type: application/json' \
    -d "{\"method\":\"$2\",\"params\":${3:-{\}}}" 2>/dev/null
}

field() { # field <json> <path>  (paths resolved by node)
  node -e 'let s="";process.stdin.on("data",c=>s+=c).on("end",()=>{try{const d=JSON.parse(s);const v=process.argv[1].split(".").reduce((a,k)=>a==null?a:a[k],d);process.stdout.write(v===undefined?"":String(v))}catch(e){}})' "$2" <<<"$1"
}

wait_route() { # wait_route <port> <seconds>
  for _ in $(seq 1 "$2"); do
    if [ "$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$1/settings-sync/api" \
      -H 'content-type: application/json' -d '{"method":"status"}')" = "200" ]; then return 0; fi
    sleep 1
  done
  return 1
}

kill_port() { lsof -ti ":$1" 2>/dev/null | xargs -r kill 2>/dev/null; }

boot() { # boot <home> <port> <logfile>
  DSH_HOME="$1" "$DSH_BIN" --profile web --no-open --port "$2" >"$3" 2>&1 &
  wait_route "$2" 60 || { echo "instance on :$2 did not come up; log:"; tail -20 "$3"; exit 1; }
}

install_plugin() { # install_plugin <home>
  DSH_HOME="$1" "$DSH_BIN" plugin --profile web add "link:$REPO" >/dev/null 2>&1 \
    || { echo "plugin install failed in $1" >&2; exit 1; }
}

say "lab at $LAB"
kill_port "$PORT_A"; kill_port "$PORT_B"
rm -rf "$LAB"
mkdir -p "$LAB"
git init --bare --initial-branch=main "$LAB/remote.git" >/dev/null 2>&1
echo "  remote: $LAB/remote.git"

# ---------------------------------------------------------------- device A
say "device A: boot, install, upload"
mkdir -p "$LAB/home-a"
DSH_HOME="$LAB/home-a" "$DSH_BIN" --profile web --no-open --port "$PORT_A" >"$LAB/boot-a.log" 2>&1 &
sleep 2; kill_port "$PORT_A"; sleep 1   # first boot only materialises the profile
install_plugin "$LAB/home-a"
boot "$LAB/home-a" "$PORT_A" "$LAB/boot-a.log"
echo "  A: http://127.0.0.1:$PORT_A/$(grep -o 'token=[A-Za-z0-9_-]*' "$LAB/boot-a.log" | head -1)"

A_PATCH="$LAB/home-a/profiles/web/cordis.patch.yml"
cat >"$A_PATCH" <<'YAML'
# profile patch written on device A
- id: agent-default-model
  config:
    provider: magpie
    model: "midea/volcengine-deepseek-v4.1-flash"
- id: lab-marker
  name: '@deepseek-ai/dsh-settings-general'
  config:
    welcomeNoticeVersion: 2026-09-28.1
YAML

# Before any configuration exists, a download must refuse rather than clear the profile.
UNCONFIGURED=$(api "$PORT_A" pull '{}')
check "a download with no repository refuses" '[ "$(field "$UNCONFIGURED" data.blocked)" = "no-snapshot" ]'
check "the profile still holds its files" '[ -s "$LAB/home-a/profiles/web/cordis.patch.yml" ] && [ -s "$LAB/home-a/profiles/web/package.json" ]'

SAVED=$(api "$PORT_A" saveConfig "{\"repoUrl\":\"$LAB/remote.git\",\"branch\":\"main\",\"autoPull\":true}")
check "device A stores its repository configuration" '[ -n "$(field "$SAVED" data.config.repoUrl)" ]'

# A configured but still empty remote is the same trap: refuse, keep the profile.
EMPTY=$(api "$PORT_A" pull '{}')
check "a download from an empty remote refuses" '[ "$(field "$EMPTY" data.blocked)" = "no-snapshot" ]'
check "the profile survived the refused download" 'grep -q "lab-marker" "$LAB/home-a/profiles/web/cordis.patch.yml"'

PUSH=$(api "$PORT_A" push '{}')
check "device A uploads" '[ "$(field "$PUSH" data.pushed)" = "true" ]'
check "remote branch exists" 'git --git-dir="$LAB/remote.git" rev-parse --verify main >/dev/null 2>&1'
check "remote carries the patch file" '[ "$(git --git-dir="$LAB/remote.git" show main:profiles/web/cordis.patch.yml 2>/dev/null | grep -c "lab-marker")" = "1" ]'

# ---------------------------------------------------------------- device B
say "device B: boot, install, download+apply"
mkdir -p "$LAB/home-b"
DSH_HOME="$LAB/home-b" "$DSH_BIN" --profile web --no-open --port "$PORT_B" >"$LAB/boot-b0.log" 2>&1 &
sleep 2; kill_port "$PORT_B"; sleep 1
install_plugin "$LAB/home-b"
boot "$LAB/home-b" "$PORT_B" "$LAB/boot-b.log"
echo "  B: http://127.0.0.1:$PORT_B/$(grep -o 'token=[A-Za-z0-9_-]*' "$LAB/boot-b.log" | head -1)"

api "$PORT_B" saveConfig "{\"repoUrl\":\"$LAB/remote.git\",\"branch\":\"main\"}" >/dev/null
PREVIEW=$(api "$PORT_B" pull '{"dryRun":true}')
check "device B previews a download without writing" '! grep -q "lab-marker" "$LAB/home-b/profiles/web/cordis.patch.yml" 2>/dev/null'
check "device B preview lists the differing file" '[ -n "$(field "$PREVIEW" data.diff.0.file)" ]'

PULL=$(api "$PORT_B" pull '{}')
check "device B applies" '[ "$(field "$PULL" data.ok)" = "true" ]'
check "device B is told to restart" '[ "$(field "$PULL" data.restartRequired)" = "true" ]'
check "device B keeps a backup" '[ -n "$(field "$PULL" data.backupDir)" ]'
check "device B patch equals device A patch" 'diff -q "$LAB/home-a/profiles/web/cordis.patch.yml" "$LAB/home-b/profiles/web/cordis.patch.yml" >/dev/null 2>&1'
check "device B package.json equals device A package.json" 'diff -q "$LAB/home-a/profiles/web/package.json" "$LAB/home-b/profiles/web/package.json" >/dev/null 2>&1'

say "device B: composition after restart"
kill_port "$PORT_B"; sleep 1
COMPOSED=$(DSH_HOME="$LAB/home-b" "$DSH_BIN" --profile web --dump-config 2>&1)
check "the downloaded row reaches the composed profile" 'printf "%s" "$COMPOSED" | grep -q "lab-marker"'
boot "$LAB/home-b" "$PORT_B" "$LAB/boot-b.log"

# ---------------------------------------------------------------- guards
say "guards"
cat >>"$LAB/home-a/profiles/web/cordis.patch.yml" <<'YAML'
- id: leaked
  config:
    apiKeyEnv: MIDEA_API_KEY
    Authorization: "Bearer abcdefghijklmnopqrstuvwxyz"
YAML
BLOCKED=$(api "$PORT_A" push '{}')
check "a credential-shaped edit is refused" '[ "$(field "$BLOCKED" data.blocked)" = "secrets" ]'
check "the remote did not receive it" '! git --git-dir="$LAB/remote.git" show main:profiles/web/cordis.patch.yml | grep -q "leaked"'
check "the refused snapshot is cleaned out of the worktree" '! grep -rq "Bearer abcdefghijklmnopqrstuvwxyz" "$LAB/home-a/settings-sync/repo" 2>/dev/null'
python3 - "$LAB/home-a/profiles/web/cordis.patch.yml" <<'PY'
import sys, re
path = sys.argv[1]
text = open(path).read()
open(path, 'w').write(text.split('- id: leaked')[0])
PY

# A publishes a change; B edits the same file locally; B must be asked first.
python3 - "$LAB/home-a/profiles/web/pnpm-workspace.yaml" <<'PY'
import sys
open(sys.argv[1], 'w').write('packages:\n  - .\nallowBuilds:\n  ssh2: true\n')
PY
api "$PORT_A" push '{}' >/dev/null
python3 - "$LAB/home-b/profiles/web/pnpm-workspace.yaml" <<'PY'
import sys
open(sys.argv[1], 'w').write('packages:\n  - .\nallowBuilds:\n  cpu-features: true\n')
PY
DRIFT=$(api "$PORT_B" pull '{}')
check "an unsynced local edit blocks the download" '[ "$(field "$DRIFT" data.blocked)" = "drift" ]'
FORCED=$(api "$PORT_B" pull '{"force":true}')
check "confirming applies anyway" '[ "$(field "$FORCED" data.ok)" = "true" ]'
check "the replaced file is recoverable from the backup" 'grep -q "cpu-features" "$(field "$FORCED" data.backupDir)/pnpm-workspace.yaml" 2>/dev/null'
check "the applied file carries the remote value" 'grep -q "ssh2" "$LAB/home-b/profiles/web/pnpm-workspace.yaml"'

# A download mirrors the snapshot: a file the remote dropped is deleted locally,
# and the rollback point taken before that delete can put it back.
git -C "$LAB/home-a/settings-sync/repo" rm -q profiles/web/pnpm-workspace.yaml
git -C "$LAB/home-a/settings-sync/repo" commit -q -m "drop the workspace file"
git -C "$LAB/home-a/settings-sync/repo" push -q origin main
MIRROR=$(api "$PORT_B" pull '{}')
check "a download reports the file it deletes" '[ "$(field "$MIRROR" data.removed.0)" = "pnpm-workspace.yaml" ]'
check "the dropped file is gone from device B" '[ ! -e "$LAB/home-b/profiles/web/pnpm-workspace.yaml" ]'
check "the deleted file is recoverable from the backup" 'grep -q "ssh2" "$(field "$MIRROR" data.backupDir)/pnpm-workspace.yaml"'
check "device B reports a rollback point" '[ -n "$(field "$(api "$PORT_B" status '{}')" data.rollback.createdAt)" ]'
UNDO=$(api "$PORT_B" rollback '{}')
check "rollback restores the deleted file" '[ "$(field "$UNDO" data.ok)" = "true" ] && grep -q "ssh2" "$LAB/home-b/profiles/web/pnpm-workspace.yaml"'
check "the used rollback point is dropped" '[ "$(field "$(api "$PORT_B" status '{}')" data.rollback.dir)" != "$(field "$MIRROR" data.backupDir)" ]'

# A device with its own rows that was never synced must ask before the first
# download replaces it — the drift anchor does not exist yet at that point.
rm -f "$LAB/home-b/settings-sync/state.json"
cat >>"$LAB/home-b/profiles/web/cordis.patch.yml" <<'YAML'
- id: local-own-row
  config:
    mine: true
YAML
FIRST=$(api "$PORT_B" pull '{}')
check "a configured device is asked before its first download" '[ "$(field "$FIRST" data.blocked)" = "confirm" ] && [ "$(field "$FIRST" data.reason)" = "first-apply" ]'
check "the confirmation lists the local configuration" '[ "$(field "$FIRST" data.ownConfig.patchRows)" -ge 1 ]'
check "nothing is written before the user confirms" 'grep -q "local-own-row" "$LAB/home-b/profiles/web/cordis.patch.yml"'
CONFIRMED=$(api "$PORT_B" pull '{"confirm":true}')
check "confirming replaces the local configuration" '[ "$(field "$CONFIRMED" data.ok)" = "true" ] && ! grep -q "local-own-row" "$LAB/home-b/profiles/web/cordis.patch.yml"'

# ---------------------------------------------------------------- teardown
say "result"
printf '  passed: %s   failed: %s\n' "$PASS" "$FAIL"
if [ "$KEEP" = "1" ]; then
  printf '\n  kept running for GUI checks:\n'
  printf '    A  http://127.0.0.1:%s/   (token in %s)\n' "$PORT_A" "$LAB/boot-a.log"
  printf '    B  http://127.0.0.1:%s/   (token in %s)\n' "$PORT_B" "$LAB/boot-b.log"
  printf '  stop with: lsof -ti :%s :%s | xargs kill\n' "$PORT_A" "$PORT_B"
  printf '  in each window: Settings → Settings sync → the page shows the same remote and each device state\n'
else
  kill_port "$PORT_A"; kill_port "$PORT_B"
  printf '\n  instances stopped; lab files left in %s\n' "$LAB"
fi
[ "$FAIL" = "0" ]
