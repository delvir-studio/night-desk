"""Write compositions/call.html from assets/calldata.js (made by build_call.py).

Every timed element is written into the HTML so the edit stays readable in the desktop app.
Call-scene time = edited call-audio time.
"""
import html, json, math, os

HERE = os.path.dirname(os.path.abspath(__file__))
V = os.path.abspath(os.path.join(HERE, ".."))
d = json.loads(open(os.path.join(V, "assets/calldata.js")).read().split("=", 1)[1].rstrip().rstrip(";"))
L = d["editLen"]
SCENE = round(L + 0.4, 2)
caps = d["captions"]
E = d["o2e"]

PX_PER_S = 140
BAR_W, HOP = 4, d["barHop"]
LANE_H = 76

def lane_path(vals):
    out = []
    for i, v in enumerate(vals):
        h = max(2.0, math.sqrt(v) * LANE_H)
        x = i * HOP * PX_PER_S
        y = (LANE_H - h) / 2
        out.append("M%.1f %.1fh%dv%.1fh-%dz" % (x, y, BAR_W, h, BAR_W))
    return "".join(out)

game = lane_path([b[0] for b in d["bars"]])
you = lane_path([b[1] for b in d["bars"]])
wave_w = int(len(d["bars"]) * HOP * PX_PER_S + 40)

# caption groups: hold to the next group when the gap is short
groups = []
for i, c in enumerate(caps):
    nxt = caps[i + 1]["start"] if i + 1 < len(caps) else SCENE
    end = nxt if nxt - c["end"] < 1.2 else c["end"] + 0.5
    end = min(end, nxt, SCENE)
    groups.append((c, round(c["start"], 2), round(end, 2)))

HILITE = {"Yes, I heard Desmond yelling about the books,": ("Desmond yelling about the books",)}

def cap_text(c):
    t = html.escape(c["text"])
    for frag in HILITE.get(c["text"], ()):
        t = t.replace(html.escape(frag), '<span class="hl">%s</span>' % html.escape(frag))
    return t

who_cls = {"Narrator": "w-nar", "Ines": "w-ines", "Rufus": "w-rufus", "You": "w-you"}
cap_html = []
for i, (c, s, e) in enumerate(groups):
    cap_html.append(
        '      <div id="cap%d" class="cap clip %s" data-start="%.2f" data-duration="%.2f" data-track-index="3">'
        '<div class="who">%s</div><div class="line">%s</div></div>'
        % (i, who_cls[c["who"]], s, e - s, c["who"], cap_text(c)))

# beats: (id, start, duration, label, sub)
you_lines = [c for c in caps if c["who"] == "You"]
B = [
    ("b-key1", E["ines1"] - 0.2, 4.0, "Switch by keypad", "Pressed 1: Ines Calloway"),
    ("b-name", you_lines[1]["start"], E["rufus"] - you_lines[1]["start"] + 3.0, "Switch by name", "“Let me talk to Rufus Baptiste”"),
    ("b-key2", E["ines2"] - 1.0, 4.0, "Switch by keypad", "Pressed 1: back to Ines"),
    ("b-barge", E["barge"], E["fine"] - E["barge"] + 3.2, "Barge-in: she reacts", "Cut off mid-answer, she loses composure"),
    ("b-clue", E["slip"], 5.0, "Clue slips", "The argument over the books, 11:40"),
    ("b-acc", you_lines[6]["start"], 3.2, "Accusation", "Odette Marsh"),
]
beat_html = []
for bid, s, du, lab, sub in B:
    beat_html.append(
        '      <div id="%s" class="beat clip" data-start="%.2f" data-duration="%.2f" data-track-index="2">'
        '<div class="stamp">%s</div><div class="sub">%s</div></div>'
        % (bid, s, du, html.escape(lab), html.escape(sub)))

# who is on the line (card lit): narrator -> ines -> rufus -> ines -> narrator (verdict)
ACTIVE = [(0, "nar"), (E["ines1"], "ines"), (E["rufus"], "rufus"), (E["ines2"], "ines"), (E["verdict"], "nar")]

page = r'''<template>
  <style>
    #root { position: absolute; inset: 0; background: #0f1115; overflow: hidden; font-family: "Inter", sans-serif; color: #f2e8d0; }
    #call-blinds { position: absolute; inset: -200px; background: repeating-linear-gradient(-24deg, rgba(242,232,208,0.035) 0 46px, rgba(0,0,0,0) 46px 120px); }
    #call-head { position: absolute; left: 192px; right: 192px; top: 84px; height: 60px; display: flex; align-items: baseline; justify-content: space-between; border-bottom: 1px solid #2b313b; }
    #call-head .brand { font-family: "Oswald", sans-serif; font-weight: 700; font-size: 38px; letter-spacing: 0.18em; color: #d9a441; }
    #call-head .num { font-family: "Oswald", sans-serif; font-size: 34px; letter-spacing: 0.06em; color: #f2e8d0; }
    #call-note { position: absolute; left: 192px; top: 156px; font-size: 28px; color: #8a8f98; }
    #board { position: absolute; left: 192px; right: 192px; top: 214px; height: 176px; display: flex; gap: 24px; }
    .card { position: relative; flex: 1; background: #161a21; border: 2px solid #2b313b; border-radius: 6px; padding: 22px 24px 0 24px; }
    .card .key { position: absolute; right: 18px; bottom: 16px; width: 50px; height: 50px; border: 2px solid #3a4250; border-radius: 6px; font-family: "Oswald", sans-serif; font-size: 32px; line-height: 46px; text-align: center; color: #8a8f98; }
    .card .lamp { position: absolute; left: 24px; top: 30px; width: 16px; height: 16px; border-radius: 50%; background: #2b313b; }
    .card .name { margin-left: 30px; font-family: "Playfair Display", serif; font-weight: 700; font-size: 40px; line-height: 1.05; color: #c9ced6; }
    .card .role { margin: 4px 0 0 30px; font-size: 28px; color: #8a8f98; }
    .card .lit { position: absolute; inset: -2px; border: 3px solid #d9a441; border-radius: 6px; opacity: 0; }
    .card .lamp-on { position: absolute; left: 24px; top: 30px; width: 16px; height: 16px; border-radius: 50%; background: #d9a441; opacity: 0; }
    .card .keyhit { position: absolute; right: 18px; bottom: 16px; width: 50px; height: 50px; border-radius: 6px; background: #d9a441; color: #0f1115; font-family: "Oswald", sans-serif; font-size: 32px; line-height: 50px; text-align: center; opacity: 0; }
    #meter { position: absolute; left: 54px; right: 20px; top: 94px; height: 30px; opacity: 0; }
    #meter .lab { position: absolute; left: 0; top: -2px; font-family: "Oswald", sans-serif; font-size: 28px; letter-spacing: 0.06em; color: #d9a441; }
    #meter .track { position: absolute; left: 150px; right: 46px; top: 10px; height: 10px; background: #2b313b; border-radius: 2px; }
    #meter .fill { position: absolute; left: 0; top: 0; height: 10px; width: 100%; background: #d9a441; border-radius: 2px; transform-origin: 0 50%; }
    #meter .val { position: absolute; right: 0; top: -5px; font-family: "Oswald", sans-serif; font-size: 28px; color: #f2e8d0; }
    #guilty { position: absolute; left: 54px; bottom: 12px; font-family: "Oswald", sans-serif; font-weight: 700; font-size: 28px; line-height: 1.25; letter-spacing: 0.14em; color: #0f1115; background: #d9a441; padding: 0 14px; opacity: 0; transform: rotate(-4deg); }
    #strip { position: absolute; left: 192px; right: 192px; top: 424px; height: 196px; }
    #strip .lane-lab { position: absolute; left: 0; width: 120px; font-family: "Oswald", sans-serif; font-size: 28px; letter-spacing: 0.12em; }
    #strip .win { position: absolute; left: 128px; right: 0; top: 0; bottom: 0; overflow: hidden; border-left: 1px solid #2b313b; }
    #wave { position: absolute; left: 0; top: 10px; }
    #strip .future { position: absolute; top: 0; bottom: 0; right: 0; width: 448px; background: rgba(15,17,21,0.78); }
    #strip .head { position: absolute; top: 0; bottom: 0; right: 448px; width: 2px; background: #f2e8d0; }
    .beat { position: absolute; left: 192px; top: 652px; }
    .beat .stamp { display: inline-block; font-family: "Oswald", sans-serif; font-weight: 700; font-size: 40px; letter-spacing: 0.12em; text-transform: uppercase; color: #d9a441; border: 3px solid #d9a441; padding: 2px 18px; transform: rotate(-1.5deg); }
    .beat .sub { display: inline-block; margin-left: 26px; font-size: 30px; color: #c9ced6; vertical-align: 6px; }
    .cap { position: absolute; left: 192px; right: 192px; top: 752px; }
    .cap .who { font-family: "Oswald", sans-serif; font-weight: 700; font-size: 34px; letter-spacing: 0.16em; text-transform: uppercase; }
    .cap .line { margin-top: 6px; font-weight: 600; font-size: 62px; line-height: 1.18; color: #f2e8d0; max-width: 1536px; }
    .cap .hl { color: #d9a441; }
    .w-nar .who { color: #a9afb8; }
    .w-ines .who { color: #d9a441; }
    .w-rufus .who { color: #d98c5f; }
    .w-you .who { color: #f2e8d0; }
    .w-you .line { color: #ffffff; }
  </style>
  <div id="root" data-composition-id="call" data-width="1920" data-height="1080" data-layout-allow-overflow>
    <div id="call-blinds"></div>
    <div id="call-head"><div class="brand">NIGHT DESK</div><div class="num">+1 848-217-4529</div></div>
    <div id="call-note">A real call, start to finish. Pauses over a second shortened; no words changed.</div>
    <div id="board">
      <div class="card" id="c-nar"><div class="lit"></div><div class="lamp"></div><div class="lamp-on"></div><div class="name">Narrator</div><div class="role">Night Desk</div></div>
      <div class="card" id="c-ines"><div class="lit"></div><div class="lamp"></div><div class="lamp-on"></div><div class="key" id="ines-key">1</div><div class="keyhit" data-layout-allow-overlap>1</div><div class="name">Ines Calloway</div><div class="role" id="ines-role">the singer</div>
        <div id="meter"><div class="lab">COMPOSURE</div><div class="track"><div class="fill"></div></div><div class="val">76</div></div></div>
      <div class="card" id="c-rufus"><div class="lit"></div><div class="lamp"></div><div class="lamp-on"></div><div class="key">2</div><div class="name">Rufus Baptiste</div><div class="role">the bandleader</div></div>
      <div class="card" id="c-odette"><div class="lit"></div><div class="lamp"></div><div class="lamp-on"></div><div class="key">3</div><div class="name">Odette Marsh</div><div class="role">the bookkeeper</div><div id="guilty">DID IT</div></div>
    </div>
    <div id="strip">
      <div class="lane-lab" style="top:30px;color:#d9a441">LINE</div>
      <div class="lane-lab" style="top:122px;color:#f2e8d0">YOU</div>
      <div class="win">
        <svg id="wave" width="__W__" height="180" viewBox="0 0 __W__ 180">
          <path d="__GAME__" fill="#d9a441"/>
          <path transform="translate(0 92)" d="__YOU__" fill="#f2e8d0"/>
        </svg>
        <div class="future"></div><div class="head"></div>
      </div>
    </div>
__BEATS__
__CAPS__
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    const L = __SCENE__;
    const WIN = 1600 - 128;
    const HEADX = WIN - 448;
    tl.fromTo("#wave", { x: HEADX }, { x: HEADX - L * __PX__, duration: L, ease: "none" }, 0);
    tl.fromTo("#root", { opacity: 0 }, { opacity: 1, duration: 0.25, ease: "power1.out" }, 0);
    const ACTIVE = __ACTIVE__;
    const ids = ["nar", "ines", "rufus", "odette"];
    ids.forEach(id => {
      tl.set("#c-" + id + " .lit", { opacity: 0 }, 0);
      tl.set("#c-" + id + " .lamp-on", { opacity: 0 }, 0);
      tl.set("#c-" + id + " .name", { color: "#8a8f98" }, 0);
    });
    let prev = null;
    ACTIVE.forEach(([t, id]) => {
      if (prev) {
        tl.to("#c-" + prev + " .lit", { opacity: 0, duration: 0.2 }, t);
        tl.to("#c-" + prev + " .lamp-on", { opacity: 0, duration: 0.2 }, t);
        tl.to("#c-" + prev + " .name", { color: "#8a8f98", duration: 0.2 }, t);
      }
      tl.fromTo("#c-" + id + " .lit", { opacity: 0 }, { opacity: 1, duration: 0.25, ease: "power2.out" }, t);
      tl.fromTo("#c-" + id + " .lamp-on", { opacity: 0 }, { opacity: 1, duration: 0.1 }, t);
      tl.to("#c-" + id + " .name", { color: "#f2e8d0", duration: 0.25 }, t);
      prev = id;
    });
    // keypad presses on Ines' card
    tl.set("#c-ines .keyhit", { opacity: 0, scale: 1 }, 0);
    [__KEY1__, __KEY2__].forEach(t => {
      tl.fromTo("#c-ines .keyhit", { opacity: 0, scale: 1.25 }, { opacity: 1, scale: 1, duration: 0.18, ease: "power3.out" }, t);
      tl.to("#c-ines .keyhit", { opacity: 0, duration: 0.4 }, t + 1.6);
    });
    // composure meter: 76 before the barge-in, 32 after it (interrupt_reaction log lines)
    const B = __BARGE__;
    const meter = { v: 76 };
    tl.fromTo(["#ines-role", "#ines-key"], { opacity: 1 }, { opacity: 0, duration: 0.2 }, B - 0.3);
    tl.fromTo("#meter", { opacity: 0 }, { opacity: 1, duration: 0.3 }, B - 0.2);
    tl.fromTo("#meter .fill", { scaleX: 0.76 }, { scaleX: 0.32, duration: 1.1, ease: "power2.inOut" }, B + 0.6);
    tl.fromTo(meter, { v: 76 }, { v: 32, duration: 1.1, ease: "power2.inOut",
      onUpdate: () => { document.querySelector("#meter .val").textContent = Math.round(meter.v); } }, B + 0.6);
    tl.to("#meter", { opacity: 0, duration: 0.4 }, __METEROFF__);
    tl.to(["#ines-role", "#ines-key"], { opacity: 1, duration: 0.4 }, __METEROFF__ + 0.4);
    // verdict: "Odette Marsh did it."
    tl.fromTo("#guilty", { opacity: 0, scale: 1.4 }, { opacity: 1, scale: 1, duration: 0.2, ease: "power3.out" }, __GUILTY__);
    // beats stamp in
    document.querySelectorAll("#root .beat").forEach(b => {
      const s = parseFloat(b.dataset.start), du = parseFloat(b.dataset.duration);
      tl.fromTo(b.querySelector(".stamp"), { opacity: 0, scale: 1.35 }, { opacity: 1, scale: 1, duration: 0.18, ease: "power3.out" }, s);
      tl.fromTo(b.querySelector(".sub"), { opacity: 0 }, { opacity: 1, duration: 0.3 }, s + 0.2);
      tl.to(b, { opacity: 0, duration: 0.25 }, s + du - 0.27);
    });
    // captions: quick in, hard kill at the end
    document.querySelectorAll("#root .cap").forEach(c => {
      const s = parseFloat(c.dataset.start), du = parseFloat(c.dataset.duration);
      tl.fromTo(c, { opacity: 0 }, { opacity: 1, duration: 0.08 }, s);
      tl.set(c, { opacity: 0 }, s + du - 0.001);
    });
    window.__timelines["call"] = tl;
  </script>
</template>
'''
verdict_did_it = [c for c in caps if c["text"] == "Odette Marsh did it."][0]["start"]
rep = {
    "__W__": str(wave_w), "__GAME__": game, "__YOU__": you, "__BEATS__": "\n".join(beat_html),
    "__CAPS__": "\n".join(cap_html), "__SCENE__": str(SCENE), "__PX__": str(PX_PER_S),
    "__ACTIVE__": json.dumps([[round(t, 2), i] for t, i in ACTIVE]),
    "__KEY1__": "%.2f" % (E["ines1"] - 0.2), "__KEY2__": "%.2f" % (E["ines2"] - 1.0),
    "__BARGE__": "%.2f" % E["barge"], "__METEROFF__": "%.2f" % (E["slip"] + 6.0),
    "__GUILTY__": "%.2f" % verdict_did_it,
}
for k, v in rep.items():
    page = page.replace(k, v)
open(os.path.join(V, "compositions/call.html"), "w").write(page)
print(json.dumps({"scene": SCENE, "groups": len(groups), "beats": len(B)}))
