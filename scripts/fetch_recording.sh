#!/usr/bin/env bash
# fetch_recording.sh -- download the latest call recording to media/demo/owner-take-N.wav, build the
# timeline, then delete it from Twilio and read back 404. Creds are read on the droplet only.
# CALLER_CH: which wav channel holds the caller (default 0 for an inbound call; set 1 if the timeline looks swapped).
set -euo pipefail
H=root@142.93.177.47; cd "$(dirname "$0")/.."
N=1; while [ -e media/demo/owner-take-$N.wav ]; do N=$((N+1)); done
W=media/demo/owner-take-$N.wav; TMP=$(mktemp -d)
ssh "$H" python3 - > "$TMP/meta.json" <<'PY'
import base64, json, urllib.request, urllib.error, subprocess
env = {}
for l in open("/etc/night-desk/twilio.env"):
    if "=" in l and not l.startswith("#"):
        a, b = l.strip().split("=", 1); env[a] = b.strip('"\'')
sid, tok = env["TWILIO_ACCOUNT_SID"], env["TWILIO_AUTH_TOKEN"]
A = {"Authorization": "Basic " + base64.b64encode(f"{sid}:{tok}".encode()).decode()}
B = f"https://api.twilio.com/2010-04-01/Accounts/{sid}"
def get(u, raw=False):
    d = urllib.request.urlopen(urllib.request.Request(u, headers=A)).read(); return d if raw else json.loads(d)
rec = get(B + "/Recordings.json?PageSize=1")["recordings"][0]
call = get(B + "/Calls/" + rec["call_sid"] + ".json")
open("/tmp/owner-take.wav", "wb").write(get(f"{B}/Recordings/{rec['sid']}.wav?RequestedChannels=2", True))
j = subprocess.run(["journalctl", "-u", "night-desk", "-o", "short-iso-precise", "--since", "@%d" % (__import__("email.utils").utils.parsedate_to_datetime(call["start_time"]).timestamp() - 20), "--no-pager"], capture_output=True, text=True).stdout
open("/tmp/owner-take.journal", "w").write(j)
urllib.request.urlopen(urllib.request.Request(f"{B}/Recordings/{rec['sid']}.json", headers=A, method="DELETE"))
try: get(f"{B}/Recordings/{rec['sid']}.json"); gone = "STILL EXISTS"
except urllib.error.HTTPError as e: gone = e.code
print(json.dumps({"duration": rec["duration"], "deleted_readback": gone}))
PY
scp -q "$H":/tmp/owner-take.wav "$W"; scp -q "$H":/tmp/owner-take.journal "$TMP/j.txt"
ssh "$H" 'rm -f /tmp/owner-take.wav /tmp/owner-take.journal'
STEPS_JSON='[["say","Where were you at eleven forty last night?"],["say","Let me talk to Rufus Baptiste."],["say","Rufus, did anyone owe you money?"],["say","Tell me everything about that night, start to finish."],["say","Stop. Answer the question."],["say","Did you hear Desmond yelling about the books?"],["say","I accuse Odette Marsh."]]' \
CALLER_CH="${CALLER_CH:-0}" python3 scripts/build_timeline.py "owner-take-$N" "$TMP/j.txt" "$W" "media/demo/owner-take-$N.timeline.json"
cat "$TMP/meta.json"; echo "saved $W (recording deleted from Twilio; readback code above must be 404)"
