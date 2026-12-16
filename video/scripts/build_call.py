"""Build the edited call audio and the caption/beat data for the demo video.

Inputs: media/demo/owner-take-1.wav (ch0 = caller, ch1 = Night Desk line),
Outputs: video/assets/call.wav (git-ignored), video/assets/calldata.js
Caption TEXT comes from the call timeline / the caller's script, never from whisper.
"""
import array, json, math, re, subprocess, sys, wave, os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "media/demo/owner-take-1.wav")
OUT_WAV = os.path.join(ROOT, "video/assets/call.wav")
OUT_JS = os.path.join(ROOT, "video/assets/calldata.js")

HOP = 0.05
GAME_TH, CALLER_TH = 40, 300
PAD = 0.15
MAX_GAP = 1.0      # gaps longer than this are shortened
KEEP_GAP = 0.6     # to this
LEAD_IN, TAIL = 0.25, 1.2

w = wave.open(SRC); sr = w.getframerate(); n = w.getnframes()
a = array.array("h", w.readframes(n))
hop = int(sr * HOP)
lev = []
for i in range(0, n - hop, hop):
    s = a[2 * i: 2 * (i + hop)]
    lev.append((i / sr,
                math.sqrt(sum(x * x for x in s[0::2]) / hop),
                math.sqrt(sum(x * x for x in s[1::2]) / hop)))
dur = n / sr

def segs(ch, th, merge=0.4, minlen=0.15):
    out, on = [], None
    for t, c0, c1 in lev:
        v = (c0, c1)[ch] > th
        if v and on is None: on = t
        if not v and on is not None: out.append([on, t]); on = None
    if on is not None: out.append([on, dur])
    m = []
    for s in out:
        if m and s[0] - m[-1][1] < merge: m[-1][1] = s[1]
        else: m.append(s)
    return [s for s in m if s[1] - s[0] >= minlen]

game = segs(1, GAME_TH)
caller = segs(0, CALLER_TH, merge=0.6, minlen=0.4)

# activity = union of both channels, padded
act = sorted([[max(0, s - PAD), min(dur, e + PAD)] for s, e in game + caller])
u = []
for s in act:
    if u and s[0] <= u[-1][1]: u[-1][1] = max(u[-1][1], s[1])
    else: u.append(s)

# keep list: speech plus gaps shortened to KEEP_GAP (split around the middle)
keep = []
start = max(0, u[0][0] - LEAD_IN)
cur = [start, u[0][1]]
for s, e in u[1:]:
    gap = s - cur[1]
    if gap > MAX_GAP:
        half = KEEP_GAP / 2
        cur[1] += half
        keep.append(cur)
        cur = [s - half, e]
    else:
        cur[1] = e
cur[1] = min(dur, cur[1] + TAIL)
keep.append(cur)

def o2e(t):
    acc = 0.0
    for s, e in keep:
        if t < s: return acc
        if t <= e: return acc + (t - s)
        acc += e - s
    return acc

edit_len = sum(e - s for s, e in keep)
removed = dur - edit_len

# ---- audio: both channels cleaned, levelled, mixed to mono, cut, normalized
fc = []
fc.append("[0:a]channelsplit=channel_layout=stereo[c][g]")
fc.append("[c]highpass=f=90,afftdn=nf=-40,loudnorm=I=-18:TP=-2:LRA=7[cn]")
fc.append("[g]highpass=f=70,afftdn=nf=-45,loudnorm=I=-18:TP=-2:LRA=7[gn]")
fc.append("[cn][gn]amix=inputs=2:normalize=0,aresample=48000[m]")
fc.append("[m]asplit=%d%s" % (len(keep), "".join("[k%d]" % i for i in range(len(keep)))))
parts = []
for i, (s, e) in enumerate(keep):
    fc.append("[k%d]atrim=%.3f:%.3f,asetpts=PTS-STARTPTS,afade=t=in:d=0.02,afade=t=out:st=%.3f:d=0.03[p%d]" % (i, s, e, max(0, e - s - 0.03), i))
    parts.append("[p%d]" % i)
fc.append("%sconcat=n=%d:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=9,aresample=48000[out]" % ("".join(parts), len(keep)))
subprocess.run(["ffmpeg", "-v", "error", "-y", "-i", SRC, "-filter_complex", ";".join(fc),
                "-map", "[out]", "-ac", "1", "-ar", "48000", OUT_WAV], check=True)

# ---- captions
# Caption TEXT is verbatim from the call timeline (game lines) and the caller's script.
# Times are source seconds read off the game channel's speech segments (40 RMS gate, 0.25 s merge),
# and off the caller channel's segments for the caller lines. Whisper was used only to confirm which
# words fall in which segment.
# Not shown: Ines' 78.86 and 89.39 lines were aborted before any audio played (game channel silent);
# her 80.44 line was cut off by the caller after "at eleven," (game audio stops at 87.5 s).
TL = json.load(open(os.path.join(ROOT, "media/demo/owner-take-1.timeline.json")))["timeline"]
G = [  # (line log time, who, [(start, end, chunk text)])
 (0.01, "Narrator", [(0.00, 2.90, "Night Desk. Desmond Vael is dead."), (3.30, 5.00, "Someone drugged his drink."),
                     (5.30, 6.35, "Three suspects."), (6.95, 10.00, "Say a name, or press one, two or three.")]),
 (12.38, "Ines", [(11.50, 15.30, "Well, well. A detective with a voice like gravel."), (15.85, 18.40, "Ask your questions, darling,"),
                  (18.85, 20.45, "but make them good ones.")]),
 (27.82, "Ines", [(27.20, 30.65, "Right there on the Halcyon stage at 11:40,"), (31.20, 33.80, "singing \"Blue Harbor Rain\" under the hot spotlight."),
                  (34.25, 36.30, "A hundred people watched me do it, darling.")]),
 (42.06, "Rufus", [(41.30, 42.70, "Make it quick, friend."), (43.35, 47.20, "I've got a band to pay and a tuba player passed out in the coat check.")]),
 (54.36, "Rufus", [(53.75, 55.65, "Nobody owes me a dime, kid,"), (56.15, 58.40, "I'm the one who does the owing."),
                   (58.70, 61.50, "Why, you hear something?"), (61.95, 64.05, "I was up on the bandstand till midnight,"),
                   (64.50, 66.10, "same as the boys can tell you.")]),
 (70.58, "Ines", [(69.65, 70.65, "Back again, darling?"), (71.05, 73.00, "I do hope you brought better questions.")]),
 (80.44, "Ines", [(80.25, 83.55, "Oh, you want the whole sorry show, do you?"), (83.95, 87.50, "Well, I opened at eleven,")]),
 (91.08, "Ines", [(90.20, 91.50, "Fine, fine."), (92.00, 94.80, "I was on stage from eleven until midnight,"),
                  (95.30, 97.10, "and then I went straight to the dressing room."), (97.80, 101.65, "I didn't go near Desmond's office, not once.")]),
 (107.63, "Ines", [(106.50, 111.40, "Yes, I heard Desmond yelling about the books,"), (111.80, 113.20, "around twenty to twelve,"),
                   (113.70, 116.75, "right through the wall while I was waiting in the wings.")]),
 (124.81, "Narrator", [(123.90, 124.90, "You got it, detective."), (125.45, 126.85, "Odette Marsh did it."),
                       (127.35, 129.20, "Her cuff had ink and ash on it."), (129.80, 131.45, "She had a key to the office."),
                       (132.15, 136.30, "She put sleeping powder in Vael's drink so she could burn the books he had found out about."),
                       (136.60, 137.55, "The police are coming."), (137.95, 140.50, "Good work, detective. Case closed.")]),
]
CALLER = ["Where were you at eleven forty last night?", "Let me talk to Rufus Baptiste.", "Rufus, did anyone owe you money?",
          "Tell me everything about that night, start to finish.", "Stop. Answer the question.",
          "Did you hear Desmond yelling about the books?", "I accuse Odette Marsh."]
lines = {round(x["t"], 2): x for x in TL if x["who"] not in ("event", "caller")}
caps = []
for t, who, chunks in G:
    full = lines[t]["text"]
    joined = " ".join(c[2] for c in chunks)
    assert full.startswith(joined), (t, joined, full)
    for s, e, txt in chunks:
        # snap to the first clearly voiced 50 ms window (soft breaths sit under the 40 gate's onset), lead 0.15 s
        v = next((t for t, c0, c1 in lev if s <= t <= s + 1.5 and c1 > 1000), s + 0.15)
        caps.append({"who": who, "text": txt, "start": max(s, v - 0.15), "end": e})
assert len(caller) == len(CALLER), caller
for (s, e), txt in zip(caller, CALLER):
    caps.append({"who": "You", "text": txt, "start": s, "end": e})
caps.sort(key=lambda c: c["start"])
for c in caps:
    print("%7.2f %7.2f  %-8s %s" % (c["start"], c["end"], c["who"], c["text"]), file=sys.stderr)

ev = {x["event"] + ":" + str(i): x for i, x in enumerate(TL) if x["who"] == "event"}
out = {
    "editLen": round(edit_len, 3), "removed": round(removed, 3), "srcLen": round(dur, 3),
    "keep": [[round(s, 3), round(e, 3)] for s, e in keep],
    "captions": [{"who": c["who"], "text": c["text"], "start": round(o2e(c["start"]), 3),
                  "end": round(o2e(c["end"]), 3), "src": round(c["start"], 2)} for c in caps],
}
# waveform bars, edit time, 20 per second
bars = []
for s, e in keep:
    for t, c0, c1 in lev:
        if s <= t < e:
            bars.append([round(min(1, c1 / 7000), 3), round(min(1, c0 / 4000), 3)])
out["bars"] = bars
out["barHop"] = HOP
out["o2e"] = {k: round(o2e(v), 3) for k, v in {
    "ines1": 11.8, "rufus": 41.5, "ines2": 69.7, "barge": 86.25, "fine": 90.2, "slip": 107.2,
    "accuse": 120.9, "verdict": 123.9}.items()}
with open(OUT_JS, "w") as f:
    f.write("window.CALL = " + json.dumps(out) + ";\n")
print(json.dumps({"editLen": out["editLen"], "removed": out["removed"], "cuts": len(keep) - 1, "o2e": out["o2e"]}))
