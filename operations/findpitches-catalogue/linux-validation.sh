#!/usr/bin/env bash
# Runs every recovery test suite on Linux (the Pi's platform) and writes one
# summary. Meant for WSL on the development PC; it works on any Debian/Ubuntu.
#
#   bash /mnt/c/Users/<you>/PitchListUK/operations/findpitches-catalogue/linux-validation.sh
#
# What it does:
#   1. installs test tooling inside the Linux distribution only (Node 22, Python venv, jq, rsync);
#   2. copies the working tree, including uncommitted changes, to ~/fp-validate
#      on the Linux filesystem. File-permission tests (mode 600) are meaningless
#      on a Windows drive, which is why the Windows run could not settle them;
#   3. runs the suites and writes ~/fp-validate-report.txt.
# It changes nothing in the Windows copy of the repository, deploys nothing and
# contacts no FindPitches service. Network use: package downloads only.
set -euo pipefail
SOURCE="${1:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"
WORK="$HOME/fp-validate"
REPORT="$HOME/fp-validate-report.txt"

echo "== tooling"
if ! command -v jq >/dev/null || ! command -v rsync >/dev/null || ! python3 -m venv --help >/dev/null 2>&1; then
  sudo apt-get update -qq && sudo apt-get install -y -qq jq rsync python3-venv python3-pip curl ca-certificates
fi
if ! command -v node >/dev/null || [ "$(node -p 'Number(process.versions.node.split(".")[0])')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash - && sudo apt-get install -y -qq nodejs
fi

echo "== copying working tree to $WORK"
# This script may replace only its dedicated Linux copy, never the source.
SOURCE="$(realpath "$SOURCE")"
[ -f "$SOURCE/package.json" ] && [ -d "$SOURCE/operations/findpitches-v3" ] || { echo 'invalid source checkout' >&2; exit 1; }
[ ! -L "$WORK" ] && [ "$(realpath -m "$WORK")" = "$(realpath "$HOME")/fp-validate" ] && [ "$SOURCE" != "$(realpath -m "$WORK")" ] || { echo 'unsafe validation copy path' >&2; exit 1; }
mkdir -p "$WORK"
rsync -a --delete --exclude .git --exclude node_modules --exclude .wrangler "$SOURCE"/ "$WORK"/
cd "$WORK" || exit 1
# Scripts copied from a Windows checkout may carry CRLF line endings and no execute bit.
find producer/fp-discovery-lab/deploy -type f \( -name '*.sh' -o -path '*/bin/*' \) -exec sed -i 's/\r$//' {} + -exec chmod +x {} +
# SQL fixture parsing must not depend on Windows checkout line endings.
find operations -type f -name '*.sql' -exec sed -i 's/\r$//' {} +
install_node_dependencies() {
  local directory="$1"
  if [ -f "$directory/package-lock.json" ]; then
    npm ci --prefix "$directory" --no-audit --no-fund
  else
    npm install --prefix "$directory" --no-audit --no-fund
  fi
}
install_node_dependencies "$WORK"
# Runtime/release tests require this package's pinned Miniflare, Wrangler,
# esbuild and undici; installing the root package alone is insufficient.
install_node_dependencies "$WORK/operations/findpitches-v3"
export V3_TOOLING_ROOT="$WORK/operations/findpitches-v3"
node -e "const {createRequire}=require('node:module');const r=createRequire(process.env.V3_TOOLING_ROOT+'/package.json');for(const m of ['miniflare','wrangler','esbuild','undici'])r.resolve(m)"
python3 -m venv "$HOME/fp-validate-venv" && "$HOME/fp-validate-venv/bin/pip" install -q pytest -r producer/fp-discovery-lab/requirements.txt

: > "$REPORT"
{ echo "FindPitches recovery: Linux validation"; date -u +"%Y-%m-%dT%H:%M:%SZ"; uname -srm; echo "node $(node --version), $(python3 --version)"; echo; } >> "$REPORT"
failures=0
run() { # name, repetitions, command...
  local name="$1" times="$2"; shift 2
  for i in $(seq 1 "$times"); do
    local log="$HOME/fp-validate-$(echo "$name" | tr ' /' '__')-$i.log"
    if "$@" > "$log" 2>&1; then result=PASS; else result=FAIL; failures=$((failures + 1)); fi
    summary=$( { grep -E '^# (tests|pass|fail|skipped) |[0-9]+ (passed|failed)' "$log" || true; } | tr '\n' ' ')
    echo "$result  $name (run $i of $times)  $summary" | tee -a "$REPORT"
    if [ "$result" = FAIL ]; then echo "      log: $log" | tee -a "$REPORT"; fi
  done
}
PY="$HOME/fp-validate-venv/bin/python"

# Test files are named by pattern: Node 22 does not accept a directory here.
# The catalogue suite runs ten times: the one intermittent failure seen on
# Windows ("a day of three-hourly re-deliveries") showed up in about 2 runs of 15.
run "catalogue (store, worker, site, pipeline)" 10 node --test tests/findpitches-catalogue/*.test.mjs
run "Pi delivery runner" 3 node --test producer/fp-discovery-lab/deploy/pi/delivery/producer-delivery.test.mjs
run "Pi script: prune" 1 bash producer/fp-discovery-lab/deploy/pi-tests/prune.test.sh
run "Pi script: source key (file modes)" 1 bash producer/fp-discovery-lab/deploy/pi-tests/source-key.test.sh
run "Pi script: alert check" 1 bash producer/fp-discovery-lab/deploy/pi-tests/alert-check.test.sh
run "discovery producer" 1 "$PY" -m pytest -q producer/fp-discovery-lab/tests
run "Mycelium" 1 "$PY" -m pytest -q pipelines/mycelium/tests
run "V3 customer and pipeline suite" 1 node --test tests/findpitches-v3/*.test.mjs

{ echo; echo "suite runs failed: $failures"; } | tee -a "$REPORT"
echo "report: $REPORT (Windows path: \\\\wsl\$\\$(. /etc/os-release && echo "${WSL_DISTRO_NAME:-$NAME}")$REPORT)"
exit $((failures > 0))
