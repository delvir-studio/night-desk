#!/usr/bin/env bash
# record_mode.sh on|off  -- toggles owner-demo recording on the droplet (never prints secrets).
set -euo pipefail
H=root@142.93.177.47; D=/etc/systemd/system/night-desk.service.d/record.conf
pid_env() { ssh "$H" 'tr "\0" "\n" < /proc/$(systemctl show -p MainPID --value night-desk)/environ | grep -E "^(RECORD_CALLS|CASE_ID|LOG_REPLIES)=" || true'; }
case "${1:-}" in
  on)
    ssh "$H" "mkdir -p $(dirname $D) && printf '[Service]\nEnvironment=RECORD_CALLS=1 CASE_ID=halcyon-room LOG_REPLIES=1\n' > $D && systemctl daemon-reload && systemctl restart night-desk"
    sleep 3; e=$(pid_env); echo "$e"
    grep -q RECORD_CALLS=1 <<<"$e" && grep -q CASE_ID=halcyon-room <<<"$e" && echo "RECORDING ON" || { echo "FAILED to verify ON"; exit 1; } ;;
  off)
    ssh "$H" "rm -f $D && rmdir --ignore-fail-on-non-empty $(dirname $D); systemctl daemon-reload && systemctl restart night-desk"
    sleep 3; e=$(pid_env)
    if grep -q -E "RECORD_CALLS|CASE_ID" <<<"$e"; then echo "$e"; echo "FAILED: still set"; exit 1; fi
    ssh "$H" 'curl -s -o /dev/null -w "healthz %{http_code}\n" http://127.0.0.1:8080/healthz'
    echo "RECORDING OFF (env verified clean)" ;;
  *) echo "usage: $0 on|off"; exit 2 ;;
esac
