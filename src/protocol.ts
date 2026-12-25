export type Inbound =
  | { type: 'setup'; callSid: string; from?: string; sessionId?: string; customParameters: Record<string, string> }
  | { type: 'prompt'; voicePrompt: string; lang?: string; last: boolean }
  | { type: 'interrupt'; utteranceUntilInterrupt: string; durationUntilInterruptMs: number }
  | { type: 'dtmf'; digit: string }
  | { type: 'info'; name?: string }
  | { type: 'error'; description: string };

export type Outbound =
  | { type: 'text'; token: string; last: boolean; lang?: string; interruptible?: boolean }
  | { type: 'language'; ttsLanguage: string; ttsProvider?: string; voice?: string; transcriptionLanguage?: string }
  | { type: 'play'; source: string; loop?: number; interruptible?: boolean }
  | { type: 'end'; handoffData?: string };

export const MAX_MESSAGE_BYTES = 16 * 1024;
/** The one place a caller's words are cut to length, before any pattern reads them, whatever state the call is in. */
export const MAX_PROMPT_CHARS = 500;

const str = (v: unknown, max = 2000): string => (typeof v === 'string' ? v.slice(0, max) : '');

export function parseInbound(raw: string): Inbound | null {
  if (raw.length > MAX_MESSAGE_BYTES) return null;
  let o: unknown;
  try { o = JSON.parse(raw); } catch { return null; }
  if (!o || typeof o !== 'object') return null;
  const m = o as Record<string, unknown>;
  switch (m.type) {
    case 'setup': {
      const callSid = str(m.callSid, 64);
      if (!callSid) return null;
      const cp: Record<string, string> = {};
      if (m.customParameters && typeof m.customParameters === 'object') {
        for (const [k, v] of Object.entries(m.customParameters as Record<string, unknown>)) cp[k.slice(0, 64)] = str(v, 512);
      }
      return { type: 'setup', callSid, from: str(m.from, 32) || undefined, sessionId: str(m.sessionId, 64) || undefined, customParameters: cp };
    }
    case 'prompt':
      return { type: 'prompt', voicePrompt: str(m.voicePrompt, MAX_PROMPT_CHARS), lang: str(m.lang, 16) || undefined, last: m.last !== false };
    case 'interrupt': {
      const d = Number(m.durationUntilInterruptMs);
      return { type: 'interrupt', utteranceUntilInterrupt: str(m.utteranceUntilInterrupt, 2000), durationUntilInterruptMs: Number.isFinite(d) && d >= 0 ? d : 0 };
    }
    case 'dtmf': {
      const digit = str(m.digit, 1);
      return /^[0-9*#]$/.test(digit) ? { type: 'dtmf', digit } : null;
    }
    case 'info': return { type: 'info', name: str(m.name, 64) || undefined };
    case 'error': return { type: 'error', description: str(m.description, 500) };
    default: return null;
  }
}
