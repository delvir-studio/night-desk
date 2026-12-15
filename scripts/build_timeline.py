#!/usr/bin/env python3
"""build_timeline.py <take> <journal.txt (journalctl -o short-iso-precise)> <take.wav> <out.json>
Caller lines: script order (say steps) matched to speech segments on the caller channel (ch1) of the dual recording.
Desk lines/events: journal, relative to ws_open. Run with a STEPS_FILE-less default import of demo_call STEPS via env DRY."""
import json, re, subprocess, sys, datetime, os
take, jfile, wav, out = sys.argv[1:5]
steps = json.loads(os.environ["STEPS_JSON"])
def secs(ts): return datetime.datetime.fromisoformat(ts).timestamp()
ev = []
for l in open(jfile):
    m = re.match(r"(\S+)\s+(?:\S+\s+)?(?:env\[\d+\]:\s*)?(\{.*\})", l.strip())
    if m:
        try: d = json.loads(m.group(2)); ev.append((secs(m.group(1)), d))
        except Exception: pass
t0 = next(t for t, d in ev if d["msg"] == "ws_open")
o = subprocess.run(["ffmpeg", "-i", wav, "-af", f"pan=mono|c0=c{os.environ.get('CALLER_CH', '1')},silencedetect=n=-38dB:d=0.9", "-f", "null", "-"], capture_output=True, text=True).stderr
st = [float(x) for x in re.findall(r"silence_start: ([\d.]+)", o)]; en = [float(x) for x in re.findall(r"silence_end: ([\d.]+)", o)]
segs = []; cur = 0.0
for s, e in zip(st, en + [1e9] * (len(st) - len(en))):
    if s > cur + 0.05: segs.append((round(cur, 1), round(s, 1)))
    cur = e
says = [v for k, v in steps if k == "say"]
tl = []
for (a, b), text in zip(segs, says): tl.append({"t": a, "end": b, "who": "caller", "text": text})
if len(segs) != len(says): print("WARN: caller segments", len(segs), "!= says", len(says), file=sys.stderr)
names = {"narrator": "Narrator", "ines": "Ines Calloway", "rufus": "Rufus Baptiste", "odette": "Odette Marsh"}
start = {}
for t, d in ev:
    r = round(t - t0, 2)
    if d["msg"] == "reply_start": start[d["voice"]] = r
    elif d["msg"] == "reply_done" and "text" in d:
        tl.append({"t": start.pop(d["voice"], r), "who": names.get(d["voice"], d["voice"]), "text": d["text"], "aborted": d["aborted"]})
    elif d["msg"] in ("suspect_switch", "interrupt_reaction", "clue_slip"):
        tl.append({"t": r, "who": "event", "event": d["msg"], **{k: v for k, v in d.items() if k not in ("msg", "call")}})
for i, (k, v) in enumerate(steps): pass
tl.sort(key=lambda x: x["t"])
json.dump({"take": take, "t0": "ws_open (call audio start)", "timeline": tl}, open(out, "w"), indent=1)
print(len(tl), "entries")
