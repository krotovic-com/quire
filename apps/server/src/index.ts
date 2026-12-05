import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const defaultWeb = path.resolve(here, '../../web/dist');
const config = loadConfig(process.env, process.env.QUIRE_WEB_DIST ? {} : { webDist: fs.existsSync(defaultWeb) ? defaultWeb : null });

const { app, queue } = await buildApp({ config, logger: true });
queue.resume();
await app.listen({ port: config.port, host: config.host });

for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    void app.close().then(() => process.exit(0));
  });
}
