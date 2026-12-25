# Night Desk QA walk (2026-12-15)

Build: commit after this walk; deployed to /opt/night-desk/dist on the droplet (dist hash verified equal to local build before the fixes, redeployed after). Number +1 848-217-4529. Tests: `npx vitest run` 73 pass (41 existing + 32 new in `tests/qa.test.ts`, which walks all three cases).

The Launch Checklist is written for web products. It is applied here where it fits; web-only items are N/A with a reason.

## 1. Security

| # | Check | Method | Result |
|---|---|---|---|
| 1.1 | POST /voice without signature -> 403 | `curl -X POST https://nightdesk.142-93-177-47.sslip.io/voice -d CallSid=...` | 403 PASS |
| 1.2 | POST /voice with bad signature -> 403 | same, `X-Twilio-Signature: AAAA` | 403 PASS |
| 1.3 | /relay without a valid session token refused | live wss: setup with no token, then bad token | both closed (1005), 0 messages sent PASS |
| 1.4 | Oversize WebSocket message closed | live wss: 40,000 byte frame (limit 16 KiB) | closed 1009 PASS |
| 1.5 | Idle unauthenticated socket | live wss: connect, send nothing | DEFECT: stayed open indefinitely. Fixed (setup deadline 10 s). Re-verified live: closed after 10.4 s, log `ws_setup_timeout`. PASS after fix |
| 1.6 | Socket flood | none existed | DEFECT: no cap on sockets. Fixed (max 20 live, extra upgrades refused; test in qa.test.ts). PASS after fix |
| 1.7 | No secrets in repo or history | `gitleaks git --redact` (23 commits) and `gitleaks dir` | no leaks; extra grep for sk-ant/AC/SK/PEM patterns over `git log -p`: none. PASS |
| 1.8 | .env ignored | `.gitignore` has .env, .env.*, data/; only `.env.example` (empty values) tracked | PASS |
| 1.9 | Env files not world-readable | `stat /etc/night-desk/*.env` | 640 root:nightdesk, dir 750 PASS |
| 1.10 | Service not root | unit `User=nightdesk`; `ps` shows node as nightdesk; NoNewPrivileges, ProtectSystem=strict, ReadWritePaths=/var/lib/night-desk, PrivateTmp | PASS |
| 1.11 | Only 80/443/22 public | `ss -tlnp`: 22 (sshd), 80/443 (caddy), 53 on loopback only; node binds 127.0.0.1:8080. ufw is inactive, so exposure depends on the binds, not a firewall | PASS (see GO-NO-GO note) |
| 1.12 | npm audit | `npm audit --omit=dev` | 0 vulnerabilities (0 high, 0 critical) PASS |
| 1.13 | Licenses compatible with MIT | production deps from lockfile: MIT 47, ISC 3, BSD-3-Clause 4, Apache-2.0 2, Unlicense 1 | PASS |
| 1.14 | LICENSE present | MIT, "Delvir Limited Liability Co." | PASS |
| 1.15 | Identity separation | grep of repo for owner names/handles; git author on all 23 commits is Delvir Studio <team@delvir.co> | PASS |
| 1.16 | Caller privacy | numbers hashed (sha256 + salt) for rate limit; logs carry hashed call ref, never numbers or (by default) speech | PASS |
| 1.17 | TLS | Caddy, automatic cert on sslip.io host; /relay served as wss | PASS |
| 1.18 | Security headers, CSP, cookies, CORS, rate-limit on forms, CAN-SPAM, privacy/terms pages, analytics | not a website: phone line, no cookies, no forms, no email | N/A |

## 2. Behaviour (unit walk, all three cases, `tests/qa.test.ts`)

| # | Check | Result |
|---|---|---|
| 2.1 | Opening names the case, three suspects, keypad | PASS x3 cases |
| 2.2 | Keypad 1/2/3 switch suspect and voice; 9 ignored | PASS x3 |
| 2.3 | Name routing ("talk to <name>") | PASS x3 |
| 2.4 | "first suspect" while another suspect is active | DEFECT: ignored (only worked before anyone was active). Fixed in `routeUtterance`. PASS after fix |
| 2.5 | Briefing ("what happened"), recap | PASS x3 |
| 2.6 | Interrupt reaction (composure down, one-shot reaction armed, history truncated) | PASS (plus existing features.test.ts) |
| 2.7 | Accuse wrong -> losing verdict, call ends; accuse right -> win verdict | PASS x3 |
| 2.8 | Accuse unknown name -> "Accuse who?", game continues | PASS x3 |
| 2.9 | Model failure fallback | adapter path (API error/refusal -> "The line crackles... say that again?") PASS (existing tests). DEFECT: an adapter that throws outside the SDK wrapper left dead air and no end-of-turn. Fixed in `session.speak`. PASS after fix |
| 2.10 | Closed for tonight when cap hit | webhook returns "closed for tonight" + Hangup PASS |
| 2.11 | Call limit (20 min) and turn limit (150) end the call with a spoken line | PASS |
| 2.12 | Rate limit (10 prompts / 20 s) | PASS |
| 2.13 | Silence, empty and whitespace prompts, partial (`last:false`) prompts | no reply, no crash PASS |
| 2.14 | `npm run sim` | starts and plays the opening; it does not handle piped stdin sent before setup completes (tooling only, not the call path). Behaviour is covered by the unit walk instead | PASS (note) |

## 3. Edge cases

| # | Check | Result |
|---|---|---|
| 3.1 | Day rolls over mid-call: case must not change | case is loaded once at socket open and held in the session; test advances the clock 36 h mid-call and the case id is unchanged. PASS |
| 3.2 | Minutes cap day rollover (UTC) | covered by existing cap test |
| 3.3 | Restart during a call | DEFECT: SIGTERM killed the process without closing sockets, so in-flight minutes never reached the daily counter. Fixed: SIGTERM/SIGINT handler and `preClose` hook terminate sockets first. Live: open socket, `systemctl restart`, minutes.json rose 499 -> 503 s, service back, /healthz ok. PASS after fix. Remaining: a hard crash or reboot loses that call's minutes (counter writes at call end) |
| 3.4 | Droplet reboot | `systemctl is-enabled night-desk caddy` = enabled/enabled, `Restart=on-failure`; not rebooted (shared droplet). PASS by configuration, not by a live reboot |
| 3.5 | Same-process concurrency | 20-socket cap; per-caller 6 calls/min |

## 4. Defects fixed (all with tests, redeployed, re-verified)
1. Unauthenticated idle sockets held open forever (setup deadline).
2. No limit on concurrent sockets.
3. "first/second/third suspect" ignored once a suspect was active.
4. Throwing model adapter produced silence instead of the fallback line.
5. Restart lost in-flight call minutes from the daily cap.

## 5. Changes after this walk (branch review-fixes, 2026-12-25, not yet deployed)
The table above is the 2026-12-15 record. These rows have changed since:
- 1.5, 1.6, 3.5: setup deadline is 5 s; idle sockets are limited apart from real calls (8 per address, 64 in total, oldest dropped first); 4 verified calls at once; a fifth caller hears the busy line.
- 2.3, 2.4, 2.7, 2.8: a suspect is switched only on an outright request; an accusation is confirmed once (`tests/routing.test.ts`).
- 2.9: empty, broken, slow and stalled replies all end in a spoken line (`tests/session_timing.test.ts`).
- 2.10, 3.3: the daily cap counts calls in progress, holds 20:45 for each live call before admitting another, and is saved every 15 s.
- 2.11, 2.13: the 20-minute limit and the silence hang-up run on timers, with an absolute stop at 20:45 in every state.
- Emergency wording, as shipped: rules read the words and choose the fixed line, the question "Is this a real emergency?" when a phrase could be either, or nothing. For what they pass on, the suspects are told to step out of the story themselves when a caller seems to be in real trouble. A wider question net exists behind a switch and is off (owner, 2026-12-25). Questions that come from a rule can be asked every time.
- The pass mark (owner, 2026-12-25) is `tests/emergency_passmark/`. Every one of its 847 sentences of real need gets the fixed line or the question, except the names in `exceptions.txt` (one: "The Christmas tree went up"). Of its 482 lines of game talk at most 5% may get the fixed line and at most 15% the question (now 0% and 2.7%). Misses found later are improvements, not blockers. 2026-12-25: grown from 481 and 463 lines with the reviewer's fifth-round list; the exact lengths are pinned in the test.
- The rules alone do not cover new wording: of 85 sentences written after they were frozen, they caught 24.
- The model's danger flag (`MODEL_DANGER_FLAG`) is off by default. It will be switched on only after the paid evaluation in `docs/MODEL_FLAG_EVAL.md` meets its targets: at least 85% of the real-need lines the rules miss flagged, and at most 3% of ordinary turns flagged. That evaluation has not been run.
- 1.3: each signed call token opens one session; a second socket with it is closed.
- Every turn reads at most 500 characters (`tests/turn_time.test.ts`).
- Tests: 1271 in 16 files. Checked in tests and the simulator, not yet on a phone call.
