import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const CLOSED_LINE = 'The Night Desk is closed for tonight. Call back tomorrow.';
export const BUSY_LINE = 'The Night Desk line is busy right now. Please call back in a few minutes.';
export const CLOSED_TWIML = `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${CLOSED_LINE}</Say><Hangup/></Response>`;
export const BUSY_TWIML = `<?xml version="1.0" encoding="UTF-8"?><Response><Say>${BUSY_LINE}</Say><Hangup/></Response>`;
export const HANGUP_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

/** No call lasts longer than this from its setup, whatever state it is in. */
export const HARD_STOP_MS = 20 * 60_000 + 45_000;
/** Minutes held for every call from the moment it is admitted: the longest it can last. */
export const RESERVE_MINUTES = HARD_STOP_MS / 60_000;

export type Room = 'ok' | 'busy' | 'closed';

/** Global daily voice-minute cap: finished calls plus calls in progress. Kept in memory, mirrored to a small JSON file. Day = UTC date. */
export class MinuteCap {
  private day = '';
  private seconds = 0;
  /** Calls in progress: when each began, and the time up to which it has been counted. */
  private live = new Map<symbol, { began: number; counted: number }>();

  constructor(private readonly limitMinutes: number, private readonly file?: string, private readonly now: () => number = Date.now) {
    this.load();
  }

  private today(): string { return new Date(this.now()).toISOString().slice(0, 10); }

  private load(): void {
    if (!this.file) return;
    try {
      const j = JSON.parse(readFileSync(this.file, 'utf8')) as { day?: unknown; seconds?: unknown };
      if (typeof j.day === 'string' && typeof j.seconds === 'number' && j.seconds >= 0) { this.day = j.day; this.seconds = j.seconds; }
    } catch { /* first run or unreadable: start empty */ }
  }

  private roll(): void {
    const t = this.today();
    if (t !== this.day) { this.day = t; this.seconds = 0; }
  }

  exceeded(): boolean { this.sync(); return this.seconds >= this.limitMinutes * 60; }

  /**
   * May another call start? Used minutes, plus what every live call may still use of its reserve, plus one full reserve for
   * the newcomer, must fit in the day. 'closed' when the day has no room left for even one call; 'busy' when room comes
   * back once the live calls end. A cap smaller than one reserve holds the whole cap for one call at a time.
   */
  room(): Room {
    if (this.exceeded()) return 'closed';
    const limit = this.limitMinutes * 60;
    const reserve = Math.min(RESERVE_MINUTES * 60, limit);
    const small = limit < RESERVE_MINUTES * 60;
    if (!small && this.seconds + reserve > limit) return 'closed';
    if (this.live.size === 0) return 'ok';
    let held = reserve;
    for (const c of this.live.values()) held += Math.max(0, reserve - (this.now() - c.began) / 1000);
    return this.seconds + held <= limit ? 'ok' : 'busy';
  }

  usedMinutes(): number { this.sync(); return this.seconds / 60; }

  liveCalls(): number { return this.live.size; }

  /** Start counting an accepted call. Returns the function that stops it (safe to call twice). */
  start(): () => void {
    const id = Symbol('call');
    this.live.set(id, { began: this.now(), counted: this.now() });
    return () => { this.sync(); if (this.live.delete(id)) this.save(); };
  }

  /** Move the running time of live calls into the counter. Time before midnight belongs to the day that ended. */
  sync(): void {
    this.roll();
    const t = this.now();
    const midnight = Date.parse(`${this.day}T00:00:00Z`);
    let add = 0;
    for (const c of this.live.values()) { add += Math.max(0, t - Math.max(c.counted, midnight)) / 1000; c.counted = t; }
    if (add > 0) { this.seconds += add; this.save(); }
  }

  addSeconds(s: number): void {
    if (!(s > 0)) return;
    this.roll();
    this.seconds += s;
    this.save();
  }

  private save(): void {
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify({ day: this.day, seconds: Math.round(this.seconds) }));
    } catch { /* persistence is best effort */ }
  }
}
