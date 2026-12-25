import { createInterface } from 'node:readline';
import WebSocket from 'ws';
import { buildServer } from './server.js';

const port = Number(process.env.SIM_PORT ?? 8099);
const url = process.env.SIM_URL ?? `ws://127.0.0.1:${port}/relay`;
let app: ReturnType<typeof buildServer> | null = null;
if (!process.env.SIM_URL) {
  app = buildServer({ publicUrl: '', dev: true });
  await app.listen({ port, host: '127.0.0.1' });
}

const ws = new WebSocket(url);
let line = '';
let lastReply = '';
const names: Record<string, string> = {};
ws.on('message', (d) => {
  const m = JSON.parse(d.toString()) as { type: string; token?: string; last?: boolean; voice?: string };
  if (m.type === 'language') { if (line) { console.log(`\n${line}`); line = ''; } process.stdout.write(`\n[voice -> ${m.voice}]\n`); }
  else if (m.type === 'text') {
    line += m.token ?? '';
    if (m.last) { console.log(line); lastReply = line; line = ''; process.stdout.write('> '); }
  } else if (m.type === 'end') { console.log('\n[call ended]'); ws.close(); }
});
ws.on('close', async () => { await app?.close(); process.exit(0); });
ws.on('open', () => {
  ws.send(JSON.stringify({ type: 'setup', callSid: 'CAsimulated000000000000000000000000', from: 'sim-caller', customParameters: names }));
  console.log('Commands: text = speak | /int = interrupt the last reply | /dtmf 1-3 | /quit');
});

/** Typed lines run at once. Piped lines wait their turn: one every SIM_PACE_MS (default 1500), after the call has started. */
const pace = process.stdin.isTTY ? 0 : Number(process.env.SIM_PACE_MS ?? 1500);
let due = 0;
createInterface({ input: process.stdin }).on('line', (l) => {
  if (!pace) { run(l); return; }
  due = Math.max(Date.now(), due) + pace;
  setTimeout(() => run(l), due - Date.now());
});

function run(l: string): void {
  const t = l.trim();
  if (!t || ws.readyState !== WebSocket.OPEN) return;
  if (pace) console.log(t);
  if (t === '/quit') { ws.close(); return; }
  if (t.startsWith('/dtmf ')) { ws.send(JSON.stringify({ type: 'dtmf', digit: t.slice(6, 7) })); return; }
  if (t.startsWith('/int')) {
    const words = lastReply.split(' ');
    ws.send(JSON.stringify({ type: 'interrupt', utteranceUntilInterrupt: words.slice(0, Math.max(1, words.length >> 1)).join(' '), durationUntilInterruptMs: 1500 }));
    console.log('[interrupted]');
    return;
  }
  ws.send(JSON.stringify({ type: 'prompt', voicePrompt: t, lang: 'en-US', last: true }));
}
