import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const CLOSED_TWIML = '<?xml version="1.0" encoding="UTF-8"?><Response><Say>The Night Desk is closed for tonight. Call back tomorrow.</Say><Hangup/></Response>';

/** Global daily voice-minute cap, kept in memory and mirrored to a small JSON file. Day = UTC date. */
export class MinuteCap {
  private day = '';
  private seconds = 0;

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

  exceeded(): boolean { this.roll(); return this.seconds >= this.limitMinutes * 60; }

  usedMinutes(): number { this.roll(); return this.seconds / 60; }

  addSeconds(s: number): void {
    if (!(s > 0)) return;
    this.roll();
    this.seconds += s;
    if (!this.file) return;
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      writeFileSync(this.file, JSON.stringify({ day: this.day, seconds: Math.round(this.seconds) }));
    } catch { /* persistence is best effort */ }
  }
}
