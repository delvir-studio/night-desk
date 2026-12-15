/** Streaming filter: strips stage directions (*...*, (...), [...]) and leading third-person narration, even when split across tokens. */
const CLOSERS: Record<string, string> = { '*': '*', '(': ')', '[': ']' };
const CUES = /\b(eyes?|hands?|fingers?|voice|jaw|smiles?|earring|bristles?|flinch\w*|pauses?|sighs?|glances?|leans?|shifts?|stiffens?|narrows?|trembl\w*|falters?|fidget\w*|looks?|turns?|swallows?|laughs?|snaps?|crosses|lights?|taps?|exhales?|smooths?|lips|shoulders?|brow|gaze|cigarette|composure|stammers?|interrupt\w*|cut off)\b/i;
const THIRD = /^(she|he|her|his)\b/i;
const PARTICIPLE = /^[A-Z][a-z]+(ed|ing)\b/;
const MAX_HOLD = 160;

export class SpeechFilter {
  private closer: string | null = null;
  private lead = true;
  private buf = '';
  private readonly names: RegExp;

  constructor(names: string[] = []) {
    const parts = names.flatMap((n) => n.split(/\s+/)).filter((p) => p.length > 2).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    this.names = new RegExp(`^(${parts.join('|') || '(?!)'})\\b`, 'i');
  }

  private strip(tok: string): string {
    let out = '';
    for (const ch of tok) {
      if (this.closer) { if (ch === this.closer) this.closer = null; continue; }
      const c = CLOSERS[ch];
      if (c) { this.closer = c; continue; }
      out += ch;
    }
    return out;
  }

  private narration(s: string): boolean {
    const t = s.trim();
    if (!t) return false;
    if (PARTICIPLE.test(t) && /\b(she|he|her|his|their)\b/i.test(t) || /^Interrupt/.test(t)) return true;
    return (THIRD.test(t) || this.names.test(t)) && CUES.test(t);
  }

  /** Could the buffered start still turn out to be narration? */
  private undecided(b: string): boolean {
    const t = b.trimStart();
    if (!t) return true;
    const m = /^(\S+)\s/.exec(t);
    if (!m) return t.length < 16; // first word still arriving
    const w = m[1]!;
    return THIRD.test(w) || this.names.test(w) || PARTICIPLE.test(w) || /^Interrupt/.test(w);
  }

  push(tok: string): string {
    const clean = this.strip(tok);
    if (!this.lead) return clean;
    this.buf += clean;
    for (;;) {
      if (!this.undecided(this.buf) || this.buf.length > MAX_HOLD) { this.lead = false; const o = this.buf.trimStart(); this.buf = ''; return o; }
      const m = /^[^.!?]*[.!?]+\s+/.exec(this.buf.trimStart());
      if (!m) return ''; // sentence not complete yet
      const sentence = m[0];
      const rest = this.buf.trimStart().slice(sentence.length);
      if (this.narration(sentence)) { this.buf = rest; continue; }
      this.lead = false; this.buf = '';
      return sentence + rest;
    }
  }

  flush(): string {
    if (!this.lead) return '';
    this.lead = false;
    const b = this.buf.trimStart(); this.buf = '';
    return this.narration(b) ? '' : b;
  }
}

export async function* filterSpeech(src: AsyncIterable<string>, names: string[]): AsyncIterable<string> {
  const f = new SpeechFilter(names);
  for await (const t of src) { const o = f.push(t); if (o) yield o; }
  const tail = f.flush();
  if (tail) yield tail;
}
