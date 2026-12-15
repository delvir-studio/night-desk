import { buildServer, configFromEnv } from './server.js';

const app = buildServer(configFromEnv());
const port = Number(process.env.PORT ?? 8080);
await app.listen({ port, host: process.env.HOST ?? '0.0.0.0' });
console.log(JSON.stringify({ msg: 'listening', port }));
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => { void app.close().finally(() => process.exit(0)); });
}
