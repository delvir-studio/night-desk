#!/usr/bin/env python3
"""Synthetic demo caller. Run ON the droplet (reads Twilio creds from /etc/night-desk/twilio.env, never prints them).
Usage: demo_call.py <take> [outdir]. Places a self-call from the Night Desk number with inline TwiML
(Polly Joanna Neural caller + DTMF), records dual-channel, downloads the WAV, prints call info JSON."""
import base64, json, os, sys, time, urllib.parse, urllib.request
from xml.sax.saxutils import escape

NUMBER = os.environ.get("NIGHT_DESK_NUMBER", "+18482174529")
VOICE = "Polly.Joanna-Neural"
# (kind, value): say text | pause seconds | digit | wait (Gather speech as a turn-end detector: returns after the other side finishes speaking; value = max seconds to wait for it to start)
STEPS = json.load(open(os.environ["STEPS_FILE"])) if os.environ.get("STEPS_FILE") else [
    ["pause", 9], ["digit", "1"], ["pause", 6], ["say", "Where were you at eleven forty last night?"], ["pause", 9],
    ["say", "Let me talk to Rufus Baptiste."], ["pause", 5], ["say", "Rufus, did anyone owe you money?"], ["pause", 8],
    ["digit", "1"], ["pause", 2], ["say", "Tell me everything about that night, start to finish."], ["pause", 3],
    ["say", "Stop. Answer the question."], ["pause", 2], ["say", "I said, where were you?"], ["pause", 10],
    ["say", "What did you hear that night?"], ["pause", 10], ["say", "Tell me about the rival club contract."], ["pause", 10],
    ["say", "Let me talk to the third suspect."], ["pause", 5], ["say", "Odette, what about the ink on your cuff?"], ["pause", 5],
    ["say", "I accuse Odette Marsh."], ["pause", 5], ["say", "Yes."], ["pause", 18],
]

def twiml():
    out = []
    for k, v in STEPS:
        if k == "say": out.append(f'<Say voice="{VOICE}">{escape(v)}</Say>')
        elif k == "pause": out.append(f'<Pause length="{max(1, round(float(v)))}"/>')
        elif k == "wait": out.append(f'<Gather input="speech" speechTimeout="{os.environ.get('SPEECH_TIMEOUT', '2')}" timeout="{int(v)}" actionOnEmptyResult="false"/>')
        elif k == "digit": out.append(f'<Play digits="ww{v}"/>')
    return "<Response>" + "".join(out) + "</Response>"

def load_env():
    env = {}
    for l in open("/etc/night-desk/twilio.env"):
        if "=" in l and not l.startswith("#"):
            a, b = l.strip().split("=", 1); env[a] = b.strip('"\'')
    return env["TWILIO_ACCOUNT_SID"], env["TWILIO_AUTH_TOKEN"]

if os.environ.get("DRY"): print(twiml()); sys.exit()
sid, tok = load_env()
AUTH = "Basic " + base64.b64encode(f"{sid}:{tok}".encode()).decode()
BASE = f"https://api.twilio.com/2010-04-01/Accounts/{sid}"

def api(path, data=None, method=None, raw=False):
    req = urllib.request.Request(BASE + path, data=urllib.parse.urlencode(data).encode() if data else None, method=method)
    req.add_header("Authorization", AUTH)
    with urllib.request.urlopen(req) as r:
        b = r.read()
        return b if raw else (json.loads(b) if b else {})

take = sys.argv[1]; outdir = sys.argv[2] if len(sys.argv) > 2 else "/tmp/demo"
os.makedirs(outdir, exist_ok=True)
if os.environ.get("DRY"): print(twiml()); sys.exit()
t_start = time.time()
call = api("/Calls.json", {"To": NUMBER, "From": NUMBER, "Twiml": twiml(), "Record": "true", "RecordingChannels": "dual"})
csid = call["sid"]; print("call", csid, flush=True)
for _ in range(300):
    c = api(f"/Calls/{csid}.json")
    if c["status"] in ("completed", "failed", "busy", "no-answer", "canceled"): break
    time.sleep(2)
rec = None
for _ in range(30):
    rs = api(f"/Calls/{csid}/Recordings.json")["recordings"]
    if rs and rs[0]["status"] == "completed": rec = rs[0]; break
    time.sleep(2)
info = {"take": take, "call_sid": csid, "status": c["status"], "duration_s": c.get("duration"), "start_epoch": t_start,
        "start_time": c.get("start_time"), "recording_sid": rec and rec["sid"], "recording_channels": rec and rec.get("channels")}
if rec:
    wav = api(f"/Recordings/{rec['sid']}.wav", raw=True)
    open(f"{outdir}/take-{take}.wav", "wb").write(wav)
    info["bytes"] = len(wav)
json.dump(info, open(f"{outdir}/take-{take}.call.json", "w"))
print(json.dumps(info))
