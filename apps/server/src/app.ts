import fs from 'node:fs';
import path from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import { ZodError } from 'zod';
import type { Config } from './config.js';
import type { AppContext, FetchFn } from './context.js';
import { openDb } from './db/index.js';
import { HttpError } from './lib/errors.js';
import { Storage } from './lib/storage.js';
import { SESSION_COOKIE } from './lib/auth.js';
import { userForSession } from './services/users.js';
import { AnthropicAi, type AiClient } from './metadata/ai.js';
import { JobQueue } from './metadata/pipeline.js';
import { authRoutes } from './routes/auth.js';
import { libraryRoutes } from './routes/libraries.js';
import { bookRoutes } from './routes/books.js';
import { uploadRoutes } from './routes/uploads.js';
import { meRoutes } from './routes/me.js';
import { readingRoutes } from './routes/reading.js';
import { progressRoutes } from './routes/progress.js';
import { DictionaryPacks } from './services/dictionaries.js';
import { UiTranslations } from './services/uiTranslations.js';
import { i18nRoutes } from './routes/i18n.js';
import { adminRoutes } from './routes/admin.js';
import { cleanupRoutes } from './routes/cleanup.js';
import { SecretBox } from './lib/secrets.js';
import { serviceKeys } from './services/serviceSettings.js';

export interface BuildOptions {
  config: Config;
  fetch?: FetchFn;
  /** Fixed AI client (tests). When left out, one is made from the credentials in effect. */
  ai?: AiClient | null;
  /** Makes the AI client when `ai` is left out (tests). */
  aiFactory?: (model: string, apiKey: string | undefined) => AiClient;
  logger?: boolean;
}

/** Create the data directory if needed and fail with an actionable message when it can't be written. */
export function ensureWritableDataDir(dir: string) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.R_OK | fs.constants.W_OK);
  } catch (err) {
    const uid = typeof process.getuid === 'function' ? ` (uid ${process.getuid()})` : '';
    throw new Error(
      `Quire can't write to its data directory ${dir}${uid}: ${(err as Error).message}. ` +
        'Give this user write access to the directory, or in Docker start the container as root (the default) so it can fix the owner itself, or set PUID/PGID.',
      { cause: err },
    );
  }
}

export async function buildApp(opts: BuildOptions): Promise<{ app: FastifyInstance; ctx: AppContext; queue: JobQueue }> {
  const { config } = opts;
  ensureWritableDataDir(config.dataDir);
  const db = openDb(path.join(config.dataDir, 'quire.db'));
  const makeAi = opts.aiFactory ?? ((model: string, apiKey: string | undefined) => new AnthropicAi(model, apiKey));
  let aiCache: { sig: string; client: AiClient | null } | null = null;
  const ctx: AppContext = {
    db,
    config,
    storage: new Storage(config.dataDir),
    secrets: new SecretBox(config.dataDir, config.secretKey),
    fetch: opts.fetch ?? fetch,
    get ai() {
      if (opts.ai !== undefined) return opts.ai;
      const k = serviceKeys(ctx);
      const sig = `${k.anthropicApiKey ?? ''}\n${k.aiModel}`;
      if (aiCache?.sig !== sig) aiCache = { sig, client: k.anthropicApiKey || k.anthropicEnv ? makeAi(k.aiModel, k.anthropicApiKey) : null };
      return aiCache.client;
    },
  };
  const queue = new JobQueue(ctx);
  const dict = new DictionaryPacks(ctx);
  ctx.dict = dict;
  const ui = new UiTranslations(ctx);
  ctx.ui = ui;

  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 2 * 1024 * 1024, trustProxy: true });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: config.maxUploadBytes, files: 200 } });
  await app.register(rateLimit, { global: false });

  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);
  app.addHook('onRequest', async (req) => {
    const sid = req.cookies[SESSION_COOKIE];
    if (sid) {
      req.user = userForSession(db, sid);
      req.sessionId = req.user ? sid : null;
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.code(err.statusCode).send({ error: err.message });
    if (err instanceof ZodError) return reply.code(400).send({ error: err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ') });
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) return reply.code(status).send({ error: (err as Error).message });
    req.log.error(err);
    return reply.code(500).send({ error: 'Something went wrong on the server.' });
  });

  authRoutes(app, ctx);
  libraryRoutes(app, ctx);
  bookRoutes(app, ctx);
  uploadRoutes(app, ctx, queue);
  meRoutes(app, ctx);
  readingRoutes(app, ctx, dict);
  progressRoutes(app, ctx);
  i18nRoutes(app, ctx, ui);
  adminRoutes(app, ctx);
  cleanupRoutes(app, ctx);
  app.get('/api/health', async () => ({ ok: true }));

  if (config.webDist && fs.existsSync(config.webDist)) {
    await app.register(fastifyStatic, {
      root: path.resolve(config.webDist),
      setHeaders: (res, file) => {
        // Hashed assets never change; everything else must revalidate so app updates arrive.
        res.header('Cache-Control', /[\\/]assets[\\/]/.test(file) ? 'public, max-age=31536000, immutable' : 'no-cache');
      },
    });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/') || /\.[a-z0-9]+(\?|$)/i.test(req.url)) return reply.code(404).send({ error: 'Not found' });
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    });
  } else {
    app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: 'Not found' }));
  }

  app.addHook('onClose', async () => { await ui.idle(); db.close(); });
  return { app, ctx, queue };
}
