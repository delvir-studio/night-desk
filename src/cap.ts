import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const CLOSED_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Say>The Night Desk is closed for tonight. Call back tomorrow.</Say><Hangup/></Response>';
export const BUSY_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Say>The Night Desk line is busy right now. Please call back in a few minutes.</Say><Hangup/></Response>';
export const HANGUP_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>';

/** Global daily voice-minute cap: finished calls plus calls in progress. Kept in memory, mirrored to a small JSON file. Day = UTC date. */
export class MinuteCap {
  private day = '';
  private seconds = 0;
  /** Calls in progress: the time up to which each one has been counted. */
  private live = new Map<symbol, number>();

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

  usedMinutes(): number { this.sync(); return this.seconds / 60; }

  liveCalls(): number { return this.live.size; }

  /** Start counting an accepted call. Returns the function that stops it (safe to call twice). */
  start(): () => void {
    const id = Symbol('call');
    this.live.set(id, this.now());
    return () => { this.sync(); if (this.live.delete(id)) this.save(); };
  }

  /** Move the running time of live calls into the counter. Time before midnight belongs to the day that ended. */
  sync(): void {
    this.roll();
    const t = this.now();
    const midnight = Date.parse(`${this.day}T00:00:00Z`);
    let add = 0;
    for (const [id, from] of this.live) { add += Math.max(0, t - Math.max(from, midnight)) / 1000; this.live.set(id, t); }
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
