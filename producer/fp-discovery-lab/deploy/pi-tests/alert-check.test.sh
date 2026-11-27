#!/usr/bin/env bash
# Tests for deploy/pi/bin/fpd-alert-check with stubbed systemctl/journalctl/vcgencmd/curl (no network, no root).
#   bash deploy/pi-tests/alert-check.test.sh
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; CHECK="$HERE/../pi/bin/fpd-alert-check"
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
STUB=$T/stub; mkdir -p "$STUB" "$T/srv/delivery/state" "$T/srv/backups" "$T/state" "$T/ctl"
KEY="api-TESTKEY0123456789abcdef"
cat > "$T/alert.env" <<EOF
SMTP2GO_API_KEY='$KEY'
ALERT_FROM='FindPitches Pi <alerts@example.test>'
ALERT_TO='ops@example.test'
ALERT_DAILY_HOUR='8'
ALERT_QUIET='off'
EOF
# --- stubs: behaviour comes from files in $T/ctl
cat > "$STUB/systemctl" <<'EOF'
#!/usr/bin/env bash
C=$CTL
case "$1" in
  show) u=$2; shift 2; v=""; for a in "$@"; do [[ $a == -p ]] && continue; [[ $a == --value ]] && continue; p=$a; done
        case "$u:$p" in
          fpd-acquire:ActiveState) cat $C/acquire_state 2>/dev/null || echo inactive ;;
          fpd-acquire:Result) [[ $(cat $C/acquire_state 2>/dev/null) == failed ]] && echo exit-code || echo success ;;
          *Timestamp) echo "Sun 2026-10-11 15:21:31 BST" ;;
          *) echo "" ;;
        esac ;;
  # per-unit state from $C/<unit>_active / $C/<unit>_enabled when present, else the shared delivery_* files
  is-active) if [[ ${2:-} == fpd-acquire.timer ]]; then cat $C/timer_active 2>/dev/null || echo active
             elif [[ -f $C/${2:-x}_active ]]; then cat "$C/${2}_active"
             else cat $C/delivery_active 2>/dev/null || echo active; fi ;;
  list-units) cat $C/failed_units 2>/dev/null ;;
  is-enabled) if [[ -f $C/${2:-x}_enabled ]]; then cat "$C/${2}_enabled"; else cat $C/delivery_enabled 2>/dev/null || echo enabled; fi ;;
  start) echo "$2" >> $C/started
         if [[ $2 == fpd-v3-delivery ]]; then echo active > $C/delivery_active
         elif [[ ! -f $C/mount_fails ]]; then rm -f $C/unmounted; fi ;;
esac
EOF
cat > "$STUB/mountpoint" <<'EOF'
#!/usr/bin/env bash
[[ -f $CTL/unmounted ]] && exit 1 || exit 0
EOF
cat > "$STUB/journalctl" <<'EOF'
#!/usr/bin/env bash
echo '[fpd-cycle] 2026-10-11T14:47:24Z EXPORT FAILED (previous export left intact)'
echo '{"export_failed": "validation failed: discovery_source not in enum"}'
echo 'Authorization: Bearer SHOULD-NEVER-APPEAR'
EOF
cat > "$STUB/vcgencmd" <<'EOF'
#!/usr/bin/env bash
case "$1" in get_throttled) echo "throttled=$(cat $CTL/throttled 2>/dev/null || echo 0x0)";; measure_temp) echo "temp=47.8'C";; esac
EOF
cat > "$STUB/curl" <<'EOF'
#!/usr/bin/env bash
# fake SMTP2GO: record argv and stdin config; write the response the test asked for
printf '%s\n' "$@" >> $CTL/curl_argv
cat >> $CTL/curl_stdin
out=""; prev=""; body=""
for a in "$@"; do [[ $prev == -o ]] && out=$a; [[ $prev == --data-binary ]] && body=${a#@}; prev=$a; done
cp "$body" $CTL/last_body.json
if [[ -f $CTL/fail ]]; then echo '{"data":{"error_code":"E_ApiResponseCodes.API_KEY_INVALID","error":"bad key"}}' > "$out"; printf 401
else echo '{"data":{"succeeded":1,"failed":0,"failures":[]}}' > "$out"; printf 200; fi
EOF
chmod +x "$STUB"/*
export PATH="$STUB:$PATH" CTL=$T/ctl FPD_ALERT_CONF=$T/alert.env FPD_ALERT_STATE=$T/state FPD_SRV=$T/srv FPD_BOOT_ID_FILE=$T/ctl/boot_id \
  FPD_RETIRED_DIR=$T/retired FPD_V3_RUNNER=$T/v3-runner.json FPD_CAT_RUNNER=$T/catalogue-runner.json
mkdir -p "$T/retired" "$T/srv/delivery/catalogue-state"
for r in v3-runner catalogue-runner; do echo '{"interval_seconds":900}' > "$T/$r.json"; done
echo boot-1 > $T/ctl/boot_id
touch "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst"
status() { # checked_at_iso rejected consecutive_failures source_age_s  (as the runner writes it: a 0-rejection delivery is a success)
  local st=delivered ls="\"$1\""; [[ $2 -gt 0 ]] && { st=rejected; ls=null; }
  printf '{"status":"%s","checked_at":"%s","last_success_at":%s,"accepted":2101,"records":2101,"rejected":%s,"consecutive_failures":%s,"error":null,"pending_rechecks":977,"source_age_seconds":%s}\n' "$st" "$1" "$ls" "$2" "$3" "$4" > "$T/srv/delivery/state/status.json"; }
offsite() { printf '{"ok":%s,"at":"%s","db_backup":"x","error":%s}\n' "$1" "$2" "$3" > "$T/srv/backups/offsite-status.json"; }
iso() { date -u -d "@$1" +%FT%TZ; }
at() { date -d "2026-10-11 $1" +%s; }   # local time today
run() { FPD_ALERT_NOW=$1 bash "$CHECK" >"$T/out" 2>&1; }
sends() { [[ -f $T/ctl/curl_argv ]] && grep -c '^https://api.smtp2go.com/v3/email/send$' $T/ctl/curl_argv || echo 0; }
subj() { jq -r .subject $T/ctl/last_body.json; }
pass=0; fail=0
ok() { if eval "$2"; then pass=$((pass+1)); else fail=$((fail+1)); echo "FAIL: $1"; echo "  out: $(head -c 400 "$T/out")"; fi; }

# 1. healthy at 07:00: nothing sent; first run records boot without a reboot notice
N=$(at 07:00); touch -d "@$N" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst"; status "$(iso $((N-300)))" 0 0 3600; offsite true "$(iso $((N-3600)))" null
run "$N"; ok "healthy sends nothing" '[[ $(sends) == 0 ]]'
# 2. daily summary at 08:07, once
N=$(at 08:07); status "$(iso $((N-300)))" 0 0 3600; run "$N"
ok "daily summary sent" '[[ $(sends) == 1 && "$(subj)" == *"daily: all OK"* ]]'
N=$(at 08:22); run "$N"; ok "daily only once" '[[ $(sends) == 1 ]]'
# 3. discovery cycle fails: one PROBLEM email containing the export error, no secrets
echo failed > $T/ctl/acquire_state; N=$(at 15:52); status "$(iso $((N-300)))" 0 0 15000; run "$N"
ok "problem email" '[[ $(sends) == 2 && "$(subj)" == *"PROBLEM: Discovery cycle FAILED"* ]]'
ok "problem body has export error" 'jq -r .text_body $T/ctl/last_body.json | grep -q "EXPORT FAILED"'
ok "journal secret filtered" '! grep -q "SHOULD-NEVER-APPEAR" $T/ctl/last_body.json'
# 4. same problem 15 min later: no email
N=$(at 16:07); run "$N"; ok "no repeat within 6h" '[[ $(sends) == 2 ]]'
# 5. 6 hours later: the source is also stale -> that is NEW, so PROBLEM; the unchanged one is NOT reminded (24 h now)
N=$(at 21:55); status "$(iso $((N-300)))" 0 0 26000; run "$N"
ok "new stale problem reported" '[[ $(sends) == 3 && "$(subj)" == *"Producer source data"* ]]'
ok "no 6-hour reminder for the unchanged one" '! jq -r .text_body $T/ctl/last_body.json | grep -q "Still wrong"'
# 6. cleared: RESOLVED only after two clear checks in a row
rm $T/ctl/acquire_state; N=$(at 22:40); status "$(iso $((N-300)))" 0 0 1200; run "$N"
ok "one clear check: not yet resolved" '[[ $(sends) == 3 ]]'
N=$(at 22:55); status "$(iso $((N-300)))" 0 0 1200; run "$N"
ok "resolved email" '[[ $(sends) == 4 && "$(subj)" == *"] RESOLVED:"* ]]'
ok "state empty after resolve" '[[ $(jq ".active|length" $T/state/state.json) == 0 ]]'
# 7. under-voltage now + delivery rejected + stalled
echo 0x50005 > $T/ctl/throttled; N=$(at 23:00); status "$(iso $((N-4000)))" 5 0 1200; run "$N"
ok "power+delivery problems" 'b=$(jq -r .text_body $T/ctl/last_body.json); [[ $(sends) == 5 && $b == *UNDER-VOLTAGE* && $b == *"rejected 5"* && $b == *"No V3 delivery"* ]]'
echo 0x50000 > $T/ctl/throttled
# 8. send failure: state not advanced, retried next run
echo 0x50005 > $T/ctl/throttled; rm -f $T/state/state.json; touch $T/ctl/fail; N=$(at 23:20); run "$N"
ok "failure logged" 'grep -q "SEND FAILED http=401" $T/out'
ok "no active state saved on failure" '[[ $(jq ".active|length" $T/state/state.json) == 0 ]]'
rm $T/ctl/fail; N=$(at 23:35); run "$N"; ok "retried after failure" '[[ $(jq ".active|length" $T/state/state.json) -ge 1 ]]'
echo 0x50000 > $T/ctl/throttled
# 9. reboot detection
echo boot-2 > $T/ctl/boot_id; N=$(at 23:50); status "$(iso $((N-300)))" 0 0 1200; run "$N"
ok "reboot notice" 'jq -r .text_body $T/ctl/last_body.json | grep -q "The Pi restarted"'
# 10. off-site backup failure and other failed unit
echo "fpd-offsite-backup.service loaded failed failed x" > $T/ctl/failed_units; offsite false "$(iso $((N-200000)))" '"rclone: 403"'
N=$(( $(at 23:50) + 900 )); run "$N"
ok "offsite problems" 'b=$(jq -r .text_body $T/ctl/last_body.json); [[ $b == *"Off-site backup failed"* && $b == *"fpd-offsite-backup.service FAILED"* && $b == *"Last off-site backup was"* ]]'
# 11. the API key is never on curl's command line, only on stdin
ok "key not in argv" '! grep -q "$KEY" $T/ctl/curl_argv'
ok "key sent as header on stdin" 'grep -q "X-Smtp2go-Api-Key: $KEY" $T/ctl/curl_stdin'
ok "key not in any email body" '! grep -rq "$KEY" $T/ctl/last_body.json'
# 12. rate limit: 8 sends in the last hour blocks the next
jq --argjson n "$N" '.sent=[range(8)|$n-60] | .active={}' $T/state/state.json > $T/s && mv $T/s $T/state/state.json
before=$(sends); run $((N+60)); ok "rate limited" '[[ $(sends) == $before ]] && grep -q "rate limit" $T/out'
# 13. --show and --test
FPD_ALERT_NOW=$N bash "$CHECK" --show > $T/out 2>&1; ok "--show lists problems" 'grep -q "offsite_failed" $T/out'
before=$(sends); FPD_ALERT_NOW=$N bash "$CHECK" --test > $T/out 2>&1; ok "--test sends" '[[ $(sends) == $((before+1)) && "$(subj)" == *"test alert"* ]]'
# 14. under-voltage that comes and goes stays ONE open problem (no flapping), clears after 24h quiet
rm -f $T/state/state.json $T/state/power_seen $T/ctl/failed_units; offsite true "$(iso $N)" null; echo boot-2 > $T/ctl/boot_id
touch -d "@$N" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst"
P0=$(( N + 7200 )); status "$(iso $P0)" 0 0 600; echo 0x50005 > $T/ctl/throttled; b0=$(sends); run $P0
ok "power problem raised" '[[ $(sends) == $((b0+1)) && "$(subj)" == *UNDER-VOLTAGE* ]]'
echo 0x50000 > $T/ctl/throttled; status "$(iso $((P0+900)))" 0 0 600; run $((P0+900))
ok "dip gone: no resolved yet" '[[ $(sends) == $((b0+1)) ]]'
echo 0x50005 > $T/ctl/throttled; status "$(iso $((P0+1800)))" 0 0 600; run $((P0+1800))
ok "dip back: no new email" '[[ $(sends) == $((b0+1)) ]]'
echo 0x50000 > $T/ctl/throttled; T2=$((P0+1800+86400+60)); touch -d "@$T2" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst"; offsite true "$(iso $T2)" null; status "$(iso $T2)" 0 0 600
b5=$(sends); run $T2; ok "24h quiet, first clear check: not yet resolved" '[[ "$(subj)" != *"] RESOLVED:"*UNDER-VOLTAGE* ]]'
status "$(iso $((T2+900)))" 0 0 600; run $((T2+900))
ok "resolved after 24h quiet" '[[ "$(subj)" == *"] RESOLVED:"*UNDER-VOLTAGE* ]]'
# 15. quiet hours 22-7: nothing sent overnight; one email at 07:00 covering what happened
sed -i "s/^ALERT_QUIET=.*/ALERT_QUIET='22-7'/" $T/alert.env
rm -f $T/state/state.json $T/state/power_seen; echo 0x0 > $T/ctl/throttled; rm -f $T/ctl/acquire_state
D=$(date -d "2026-10-12 21:30" +%s); touch -d "@$D" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst"; offsite true "$(iso $D)" null
status "$(iso $D)" 0 0 600; run $D; b1=$(sends)
Q=$(date -d "2026-10-12 23:30" +%s); echo failed > $T/ctl/acquire_state; status "$(iso $Q)" 0 0 600; run $Q
ok "quiet: no email at 23:30" '[[ $(sends) == $b1 ]] && grep -q "quiet hours" $T/out'
Q2=$(date -d "2026-10-13 02:00" +%s); rm $T/ctl/acquire_state; status "$(iso $Q2)" 3 0 600; run $Q2
ok "quiet: no email at 02:00" '[[ $(sends) == $b1 ]]'
M=$(date -d "2026-10-13 07:07" +%s); touch -d "@$M" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst"; offsite true "$(iso $M)" null; status "$(iso $M)" 3 0 600; run $M
ok "07:07 one email" '[[ $(sends) == $((b1+1)) ]]'
ok "still-present problem reported as new" 'jq -r .text_body $T/ctl/last_body.json | grep -q "rejected 3"'
ok "cleared overnight problem listed" 'jq -r .text_body $T/ctl/last_body.json | grep -q "During quiet hours" && jq -r .text_body $T/ctl/last_body.json | grep -q "Discovery cycle FAILED"'
ok "overnight cleared after send" '[[ $(jq ".overnight|length" $T/state/state.json) == 0 ]]'
Q3=$(date -d "2026-10-13 22:15" +%s); status "$(iso $Q3)" 0 0 600; run $Q3
ok "resolution at 22:15 held" '[[ $(sends) == $((b1+1)) ]]'
ok "html part present" 'jq -e .html_body $T/ctl/last_body.json >/dev/null'
ok "html has sections and status table" 'jq -r .html_body $T/ctl/last_body.json | grep -q "During quiet hours" && jq -r .html_body $T/ctl/last_body.json | grep -q "Pi status"'
ok "html is escaped" '! jq -r .html_body $T/ctl/last_body.json | grep -q "(previous export left intact)<"'
ok "key not in html" '! jq -r .html_body $T/ctl/last_body.json | grep -q "$KEY"'
# 16. discovery timer left off (22 Oct incident) and a stale export: both raised outside quiet hours
sed -i "s/^ALERT_QUIET=.*/ALERT_QUIET='off'/" $T/alert.env
rm -f $T/state/state.json; mkdir -p $T/srv/export/full
W=$(date -d "2026-10-14 13:00" +%s); touch -d "@$W" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst"; offsite true "$(iso $W)" null
touch -d "@$((W-5*3600))" $T/srv/export/full/current.jsonl; echo inactive > $T/ctl/timer_active
status "$(iso $W)" 0 0 600; b2=$(sends); run $W
ok "timer off raised" '[[ $(sends) == $((b2+1)) ]] && jq -r .text_body $T/ctl/last_body.json | grep -q "Discovery timer is OFF"'
ok "stale export raised" 'jq -r .text_body $T/ctl/last_body.json | grep -q "Newest full export is 5.0h old"'
echo active > $T/ctl/timer_active; touch -d "@$((W+3600-600))" $T/srv/export/full/current.jsonl; status "$(iso $((W+3600)))" 0 0 600; run $((W+3600))
touch -d "@$((W+3600-3*3600-40*60))" $T/srv/export/full/current.jsonl
touch -d "@$((W+3600-5*3600))" $T/srv/export/full/current.jsonl; FPD_ALERT_NOW=$((W+3600)) bash "$CHECK" --show > $T/show 2>&1
ok "show lists a 5h-old export" 'grep -q "Newest full export is 5.0h old" $T/show'
touch -d "@$((W+3600-3*3600-40*60))" $T/srv/export/full/current.jsonl
ok "normal 3h40m gap is not stale" '! FPD_ALERT_NOW=$((W+3600)) bash "$CHECK" --show 2>/dev/null | grep -q "Newest full export"'
touch -d "@$((W+3600-600))" $T/srv/export/full/current.jsonl
ok "fresh export and timer on: no new problem" '! grep -q "Discovery timer is OFF" $T/out || [[ "$(subj)" == *RESOLVED* ]]'
# 17. self-repair after a power cut (24 Oct): delivery enabled but dead -> started and reported once; not before go-live;
#     never from --show; data disk unmounted -> mounted, or reported if the mount fails
rm -f $T/state/state.json $T/ctl/started; H=$(date -d "2026-10-24 13:22" +%s)
touch -d "@$H" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst" $T/srv/export/full/current.jsonl; offsite true "$(iso $H)" null; status "$(iso $H)" 0 0 600
echo inactive > $T/ctl/delivery_active; FPD_ALERT_NOW=$H bash "$CHECK" --show > $T/show 2>&1
ok "--show never repairs" '[[ ! -f $T/ctl/started ]] && grep -q "delivery_down" $T/show'
b3=$(sends); run $H
ok "dead delivery started" 'grep -qx fpd-v3-delivery $T/ctl/started && [[ $(cat $T/ctl/delivery_active) == active ]]'
ok "repair reported by email" '[[ $(sends) == $((b3+1)) ]] && jq -r .text_body $T/ctl/last_body.json | grep -q "started it automatically"'
ok "no delivery_down after repair" '! jq -r .text_body $T/ctl/last_body.json | grep -q "is not running"'
touch -d "@$((H+900))" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst" $T/srv/export/full/current.jsonl; status "$(iso $((H+900)))" 0 0 600
run $((H+900)); ok "repair notice: one clear check, not yet resolved" '[[ "$(subj)" != *RESOLVED* ]] && [[ $(jq -r ".active.auto_started_delivery.absent" $T/state/state.json) == 1 ]]'
run $((H+905)); ok "repair then resolves" '[[ "$(subj)" == *RESOLVED* ]]'
rm -f $T/ctl/started; echo inactive > $T/ctl/delivery_active; echo disabled > $T/ctl/delivery_enabled; run $((H+1000))
ok "not enabled (pre go-live): never started" '[[ ! -f $T/ctl/started ]]'
rm -f $T/ctl/delivery_enabled; echo activating > $T/ctl/delivery_active; run $((H+1100))
ok "self-restarting unit left alone" '[[ ! -f $T/ctl/started ]]'
echo active > $T/ctl/delivery_active; rm -f $T/state/state.json; touch $T/ctl/unmounted; b4=$(sends); run $((H+1200))
ok "unmounted disk mounted and reported" '[[ ! -f $T/ctl/unmounted ]] && [[ $(sends) == $((b4+1)) ]] && jq -r .text_body $T/ctl/last_body.json | grep -q "mounted it automatically"'
touch $T/ctl/unmounted $T/ctl/mount_fails; FPD_ALERT_NOW=$((H+1300)) bash "$CHECK" --show > $T/show 2>&1
ok "failed mount reported as disk_unmounted" 'grep -q "is NOT mounted" $T/show'
rm -f $T/ctl/unmounted $T/ctl/mount_fails
# 15. 4 Nov (V3 D1 incident): V3's own reason is shown; a failing recheck poll is its own alert even while delivery succeeds
R=$((H+2000)); touch -d "@$R" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst" $T/srv/export/full/current.jsonl
printf '{"status":"failed","checked_at":"%s","accepted":0,"records":0,"rejected":0,"consecutive_failures":3,"error":"recheck_http_400","error_v3":"request_failed:database_busy","source_age_seconds":600}\n' "$(iso $R)" > "$T/srv/delivery/state/status.json"
FPD_ALERT_NOW=$R bash "$CHECK" --show > $T/show 2>&1
ok "delivery_failing shows V3's reason" 'grep -q "error=recheck_http_400 (V3: request_failed:database_busy)" $T/show'
printf '{"status":"delivered","checked_at":"%s","accepted":2743,"records":2743,"rejected":0,"consecutive_failures":0,"error":null,"source_age_seconds":600,"recheck_error":"recheck_http_400","recheck_error_v3":"request_failed:database_busy","recheck_consecutive_failures":2,"recheck_retry_after":"2026-11-04T13:00:00.000Z","recheck_last_success_at":"2026-11-03T20:54:37.615Z"}\n' "$(iso $R)" > "$T/srv/delivery/state/status.json"
FPD_ALERT_NOW=$R bash "$CHECK" --show > $T/show 2>&1
ok "recheck_failing raised while delivery itself succeeds" 'grep -q "recheck_failing" $T/show && grep -q "V3: request_failed:database_busy" $T/show && grep -q "Exports are still delivered" $T/show && ! grep -q "delivery_failing" $T/show'
printf '{"status":"delivered","checked_at":"%s","accepted":2743,"records":2743,"rejected":0,"consecutive_failures":0,"error":null,"source_age_seconds":600,"recheck_error":"recheck_http_400","recheck_consecutive_failures":1}\n' "$(iso $R)" > "$T/srv/delivery/state/status.json"
FPD_ALERT_NOW=$R bash "$CHECK" --show > $T/show 2>&1
ok "a single failed poll is not yet an alert" '! grep -q "recheck_failing" $T/show'
# ---------------------------------------------------------------- 27 Nov 2026: delivery incidents, recovery, retirement
fresh() { printf '{"active":{},"sent":[],"daily":"%s","boot":"%s"}\n' "$(date -d "@$1" +%F)" "$(cat $T/ctl/boot_id)" > $T/state/state.json; }
host_ok() { touch -d "@$1" "$T/srv/backups/fpd-20261011T0320Z.sqlite.zst" $T/srv/export/full/current.jsonl; offsite true "$(iso $1)" null; }
v3() { # delivered|failed attempt_epoch [failures_in_a_row [last_success_iso]]  (a failure carries the last success's counts)
  if [[ $1 == delivered ]]; then printf '{"status":"delivered","checked_at":"%s","last_success_at":"%s","accepted":2964,"records":2964,"rejected":0,"consecutive_failures":0,"error":null,"pending_rechecks":0,"source_age_seconds":1800}\n' "$(iso $2)" "$(iso $2)"
  else printf '{"status":"failed","checked_at":"%s","last_success_at":"%s","accepted":2964,"records":2964,"rejected":0,"consecutive_failures":%s,"error":"ingest_http_503","error_v3":"source_storage_protective_pause","pending_rechecks":0,"source_age_seconds":1800}\n' "$(iso $2)" "${4:-2026-11-24T07:31:59Z}" "$3"; fi > "$T/srv/delivery/state/status.json"; }
cat_st() { # same, for the production catalogue delivery
  if [[ $1 == delivered ]]; then printf '{"status":"delivered","checked_at":"%s","last_success_at":"%s","accepted":582,"records":582,"rejected":0,"consecutive_failures":0,"error":null,"pending_rechecks":0,"source_age_seconds":1800}\n' "$(iso $2)" "$(iso $2)"
  else printf '{"status":"failed","checked_at":"%s","last_success_at":"%s","accepted":582,"records":582,"rejected":0,"consecutive_failures":%s,"error":"ingest_http_500","error_v3":"catalogue_unavailable","pending_rechecks":0,"source_age_seconds":1800}\n' "$(iso $2)" "${4:-2026-11-24T07:30:00Z}" "$3"; fi > "$T/srv/delivery/catalogue-state/status.json"; }
bodyhas() { jq -r .text_body $T/ctl/last_body.json | grep -qF -- "$1"; }
rm -f $T/state/power_seen $T/ctl/started $T/ctl/failed_units $T/ctl/acquire_state $T/ctl/delivery_enabled; echo 0x0 > $T/ctl/throttled
echo active > $T/ctl/delivery_active; echo active > $T/ctl/timer_active

# 18. The 24-27 Nov incident replayed: V3 refuses every delivery (storage pause) and the runner backs off to hourly
#     attempts, while the catalogue delivery is healthy. Before: a stall PROBLEM and a RESOLVED every hour. Now: one PROBLEM.
D0=$(date -d "2026-11-24 10:30" +%s); fresh $D0; b7=$(sends)
att=( $D0 $((D0+900)) $((D0+2700)) ); for k in $(seq 1 10); do att+=( $((D0+2700+k*3600)) ); done
for c in $(seq 0 44); do
  t=$((D0+420+c*900)); n=0; last=0; for x in "${att[@]}"; do (( x <= t )) && { n=$((n+1)); last=$x; }; done
  (( n > 0 )) && v3 failed $last $n; cat_st delivered $((t-300)); host_ok $t; run $t
done
ok "incident: exactly one email over 11 hours" '[[ $(sends) == $((b7+1)) ]]'
ok "incident: it is the failing PROBLEM, not a stall" '[[ "$(subj)" == *"PROBLEM: V3 delivery failing"* ]] && ! bodyhas "No V3 delivery attempt"'
ok "incident: last attempt, last success and failures in a row" 'bodyhas "last successful delivery 2026-11-24T07:31:59Z" && bodyhas "in a row" && bodyhas "(V3: source_storage_protective_pause)"'
ok "incident: only the failing problem is open" '[[ $(jq -r ".active|keys|join(\",\")" $T/state/state.json) == delivery_failing ]]'
t=$(date -d "2026-11-25 08:07" +%s); v3 failed $((t-1500)) 24; cat_st delivered $((t-300)); host_ok $t; run $t
ok "next morning: daily summary lists it" '[[ "$(subj)" == *"daily: 1 open problem"* ]]'
ok "daily: last attempt FAILED with the V3 reason" 'bodyhas "FAILED (ingest_http_503, V3: source_storage_protective_pause; 24 in a row)"'
ok "daily: old figures labelled as the last success's" 'bodyhas "last successful delivery Tue 24 Nov 07:31, its figures: 2964 of 2964 accepted, 0 rejected"'
ok "daily: production delivery shown" 'bodyhas "Catalogue delivery: last attempt" && bodyhas "582 of 582 accepted"'
b8=$(sends); t=$(date -d "2026-11-25 10:52" +%s); v3 failed $((t-1500)) 26; cat_st delivered $((t-300)); host_ok $t; run $t
ok "24h on: no STILL WRONG (the daily summary was the reminder)" '[[ $(sends) == $b8 ]]'

# 19. The runner stops trying (stall); a failed attempt is NOT a recovery; a success resolves after two checks.
S0=$(date -d "2026-11-26 09:07" +%s); fresh $S0; b9=$(sends)
v3 failed $((S0-1200)) 5; cat_st delivered $((S0-300)); host_ok $S0; run $S0
ok "failing raised" '[[ $(sends) == $((b9+1)) && "$(subj)" == *"V3 delivery failing"* ]]'
t=$((S0+6000)); cat_st delivered $((t-300)); host_ok $t; run $t
ok "stall raised once the retry window (1 h + 30 min) has passed" '[[ $(sends) == $((b9+2)) && "$(subj)" == *"No V3 delivery attempt"* ]]'
t=$((t+900)); v3 failed $((t-60)) 6; cat_st delivered $((t-300)); host_ok $t; run $t
t=$((t+900)); cat_st delivered $((t-300)); host_ok $t; run $t
ok "a failed attempt clears the stall check but sends no RESOLVED" '[[ $(sends) == $((b9+2)) && $(jq -r ".active.delivery_stalled.absent" $T/state/state.json) == 0 ]]'
t=$((t+900)); v3 delivered $((t-60)); cat_st delivered $((t-300)); host_ok $t; run $t
ok "recovery check 1 of 2: nothing yet" '[[ $(sends) == $((b9+2)) ]]'
t=$((t+900)); v3 delivered $((t-60)); cat_st delivered $((t-300)); host_ok $t; run $t
ok "recovery confirmed: one RESOLVED covering both" '[[ $(sends) == $((b9+3)) && "$(subj)" == *"] RESOLVED:"* ]] && bodyhas "No V3 delivery attempt" && bodyhas "V3 delivery failing"'
ok "nothing open after recovery" '[[ $(jq ".active|length" $T/state/state.json) == 0 ]]'
# a success followed by a failure on the next check: no email either way, still open
F0=$(date -d "2026-11-26 15:07" +%s); fresh $F0; b10=$(sends)
v3 failed $((F0-600)) 3; cat_st delivered $((F0-300)); host_ok $F0; run $F0
t=$((F0+900)); v3 delivered $((t-60)); cat_st delivered $((t-300)); host_ok $t; run $t
ok "flap: one good check, not resolved" '[[ $(sends) == $((b10+1)) && $(jq -r ".active.delivery_failing.absent" $T/state/state.json) == 1 ]]'
t=$((t+900)); v3 failed $((t-60)) 2 "$(iso $((t-960)))"; cat_st delivered $((t-300)); host_ok $t; run $t
ok "flap: failing again, no email, confirmation restarts" '[[ $(sends) == $((b10+1)) && $(jq -r ".active.delivery_failing.absent" $T/state/state.json) == 0 ]]'

# 20. The production catalogue delivery has the same protections, and a stopped one is raised at once.
C0=$(date -d "2026-11-26 17:07" +%s); fresh $C0; b11=$(sends)
catt=( $((C0-1800)) $((C0-900)) $((C0+900)) ); for k in 1 2 3 4 5 6; do catt+=( $((C0+900+k*3600)) ); done
for c in $(seq 0 27); do
  t=$((C0+c*900)); n=0; last=0; for x in "${catt[@]}"; do (( x <= t )) && { n=$((n+1)); last=$x; }; done
  cat_st failed $last $n; v3 delivered $((t-300)); host_ok $t; run $t
done
ok "catalogue failing hourly: exactly one PROBLEM over 7 hours" '[[ $(sends) == $((b11+1)) && "$(subj)" == *"PROBLEM: Catalogue delivery failing"* ]]'
ok "catalogue: reason and last success shown" 'bodyhas "(catalogue: catalogue_unavailable)" && bodyhas "last successful delivery 2026-11-24T07:30:00Z"'
last=${catt[-1]}; t=$((last+5500)); cat_st failed $last 9; v3 delivered $((t-300)); host_ok $t; run $t
ok "catalogue stall raised" '[[ "$(subj)" == *"No catalogue delivery attempt"* ]]'
for k in 1 2; do t=$((t+900)); cat_st delivered $((t-60)); v3 delivered $((t-300)); host_ok $t; run $t; done
ok "catalogue recovery confirmed after two good checks" '[[ "$(subj)" == *"] RESOLVED:"* ]] && bodyhas "Catalogue delivery failing"'
t=$((t+900)); echo inactive > $T/ctl/fpd-catalogue-delivery_active; cat_st delivered $((t-60)); v3 delivered $((t-300)); host_ok $t; b12=$(sends); run $t
ok "catalogue service stopped: raised at the first check" '[[ $(sends) == $((b12+1)) && "$(subj)" == *"fpd-catalogue-delivery service is enabled but not running"* ]]'
rm -f $T/ctl/fpd-catalogue-delivery_active

# 21. Retiring V3: explicit marker + disabled + stopped. Its open problems are closed as RETIRED (never RESOLVED),
#     then nothing about V3; the summary says retired; the self-repair never starts it. Without the marker, or with the
#     unit still enabled and running, it is NOT retired.
R0=$(date -d "2026-11-27 11:07" +%s); fresh $R0; b13=$(sends); rm -f $T/ctl/started
v3 failed $((R0-600)) 73; cat_st delivered $((R0-300)); host_ok $R0; run $R0
ok "retire: V3 failing open" '[[ $(sends) == $((b13+1)) ]]'
echo "retired 2026-11-27 (approved by Chris): V3 storage pause; production uses the catalogue delivery" > $T/retired/fpd-v3-delivery
echo disabled > $T/ctl/fpd-v3-delivery_enabled; echo inactive > $T/ctl/fpd-v3-delivery_active
t=$((R0+900)); cat_st delivered $((t-300)); host_ok $t; run $t
ok "retire: one RETIRED notice, not RESOLVED" '[[ $(sends) == $((b13+2)) && "$(subj)" == *"RETIRED: V3 delivery is retired; 1 open V3 problem(s) closed"* ]] && bodyhas "Closed by retirement" && ! bodyhas "Resolved:"'
ok "retire: summary says retired" 'bodyhas "V3 delivery: retired (retired 2026-11-27"'
ok "retire: no V3 problem open" '[[ $(jq -r "[.active|keys[]|select(startswith(\"delivery\"))]|length" $T/state/state.json) == 0 ]]'
for k in 2 3 4 5; do t=$((R0+k*900)); cat_st delivered $((t-300)); host_ok $t; run $t; done
ok "retire: silent afterwards (old status file left in place)" '[[ $(sends) == $((b13+2)) ]]'
ok "retire: never auto-started" '! grep -qx fpd-v3-delivery $T/ctl/started 2>/dev/null'
FPD_ALERT_NOW=$t bash "$CHECK" --show > $T/show 2>&1
ok "retire: --show has no V3 problem and says retired" '! grep -q "^delivery_" $T/show && grep -q "V3 delivery: retired" $T/show'
rm $T/retired/fpd-v3-delivery; t=$((t+900)); cat_st delivered $((t-300)); host_ok $t; b14=$(sends); run $t
ok "no marker: a stopped, disabled service is reported, not retired" '[[ $(sends) == $((b14+1)) ]] && bodyhas "fpd-v3-delivery service is not running"'
echo "retired" > $T/retired/fpd-v3-delivery; echo enabled > $T/ctl/fpd-v3-delivery_enabled; echo active > $T/ctl/fpd-v3-delivery_active
FPD_ALERT_NOW=$t bash "$CHECK" --show > $T/show 2>&1
ok "marked but enabled and running: conflict reported, still monitored" 'grep -q "retirement_conflict" $T/show && grep -q "delivery_failing" $T/show'
echo inactive > $T/ctl/fpd-v3-delivery_active; rm -f $T/ctl/started; t=$((t+900)); cat_st delivered $((t-300)); host_ok $t; run $t
ok "marked: never auto-started even if left enabled" '! grep -qx fpd-v3-delivery $T/ctl/started 2>/dev/null'
rm -f $T/retired/fpd-v3-delivery $T/ctl/fpd-v3-delivery_enabled $T/ctl/fpd-v3-delivery_active

# 22. Incident state survives a restart: after a reboot the open problem is not announced again as new.
P1=$(date -d "2026-11-27 14:07" +%s); fresh $P1; b15=$(sends)
v3 delivered $((P1-300)); cat_st failed $((P1-600)) 4; host_ok $P1; run $P1
ok "restart: incident open" '[[ $(sends) == $((b15+1)) ]]'
echo boot-3 > $T/ctl/boot_id; t=$((P1+900)); v3 delivered $((t-300)); cat_st failed $((t-600)) 5; host_ok $t; run $t
ok "restart: Pi restarted notice only, the incident is not new again" '[[ $(sends) == $((b15+2)) && "$(subj)" == *"Pi restarted"* ]] && ! bodyhas "New problems"'
ok "restart: incident start time kept" '[[ $(jq -r ".active.catalogue_delivery_failing.since" $T/state/state.json) == $P1 ]]'

echo "alert-check tests: $pass passed, $fail failed"; [[ $fail == 0 ]]
