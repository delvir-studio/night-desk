// Usage (droplet): node scripts/dialogue_eval.mjs [case.json]  -- prints each suspect's reply to common questions.
import { loadCase, createGame, switchTo, planTurn, buildSystemParts } from '../dist/src/engine.js';
import { AnthropicAdapter } from '../dist/src/anthropic.js';
const kase = loadCase(process.argv[2] ?? 'halcyon-room.json');
const llm = new AnthropicAdapter({ log: () => {} });
const Q = ['Where were you at eleven forty last night?', 'Did anyone owe you money?', 'Tell me everything about that night, start to finish.', 'Did you hear Desmond yelling about the books?', 'Who do you think did it?', 'Did you go into the office?'];
for (const s of kase.suspects) {
  for (const q of Q) {
    const g = createGame(kase); switchTo(g, s.id);
    const plan = planTurn(g, q); const p = buildSystemParts(g, plan);
    let out = ''; for await (const t of llm.generate([{ role: 'system', content: p.stable }, { role: 'system', content: p.turn }, { role: 'user', content: q }], { plan, maxTokens: 80 })) out += t;
    console.log(`${s.id.padEnd(7)}| ${q}\n       > ${out.trim()}`);
  }
}
