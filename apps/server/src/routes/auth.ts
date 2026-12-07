import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireUser, SESSION_COOKIE, setSessionCookie } from '../lib/auth.js';
import { HttpError } from '../lib/errors.js';
import { changePassword, checkLogin, createSession, createUser, deleteSession, listSessions, revokeOtherSessions, revokeSession, userCount } from '../services/users.js';
import { notFound } from '../lib/errors.js';
import { acceptInvite, createLibrary, inviteInfo } from '../services/libraries.js';
import { availableEngines } from '../services/lookup.js';
import type { ServerInfo } from '@quire/shared';
import { defaultLanguage } from '../services/appSettings.js';
import { serviceKeys } from '../services/serviceSettings.js';

export function authRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get('/api/info', async (): Promise<ServerInfo> => {
    const k = serviceKeys(ctx);
    const n = userCount(ctx.db);
    return {
      needsSetup: n === 0,
      registrationOpen: n === 0 || ctx.config.openRegistration,
      providers: { file: true, openlibrary: !ctx.config.offline, googlebooks: !ctx.config.offline, comicvine: !!k.comicVine, metron: !!(k.metronUser && k.metronPassword), ai: !!ctx.ai },
      translationEngines: availableEngines(ctx),
      defaultLanguage: defaultLanguage(ctx),
      aiUiTranslation: !!ctx.ai?.translateUi && !ctx.config.offline,
    };
  });

  const register = z.object({
    username: z.string(), password: z.string(), displayName: z.string().optional(), email: z.string().nullish(), invite: z.string().optional(),
  });
  app.post('/api/auth/register', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = register.parse(req.body);
    const first = userCount(ctx.db) === 0;
    // An invite link lets someone create an account even when registration is closed.
    if (body.invite) inviteInfo(ctx.db, body.invite);
    else if (!first && !ctx.config.openRegistration) throw new HttpError(403, 'Registration is closed. Ask for an invite link.');
    const user = await createUser(ctx.db, body);
    createLibrary(ctx.db, user.id, ctx.ui?.text(defaultLanguage(ctx), 'library.defaultName') ?? 'My books');
    if (body.invite) acceptInvite(ctx.db, user.id, body.invite);
    const s = createSession(ctx.db, user.id, req.headers['user-agent'] ?? null);
    setSessionCookie(reply, s.id, s.expiresAt, ctx.config.secureCookies);
    return user;
  });

  app.post('/api/auth/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const body = z.object({ login: z.string(), password: z.string() }).parse(req.body);
    const user = await checkLogin(ctx.db, body.login, body.password);
    if (!user) throw new HttpError(401, 'Wrong username or password.');
    const s = createSession(ctx.db, user.id, req.headers['user-agent'] ?? null);
    setSessionCookie(reply, s.id, s.expiresAt, ctx.config.secureCookies);
    return user;
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.sessionId) deleteSession(ctx.db, req.sessionId);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  });

  app.get('/api/auth/me', async (req) => requireUser(req));

  app.post('/api/auth/password', async (req) => {
    const u = requireUser(req);
    const body = z.object({ current: z.string(), next: z.string() }).parse(req.body);
    await changePassword(ctx.db, u.id, body.current, body.next);
    return { ok: true };
  });

  app.get('/api/sessions', async (req) => listSessions(ctx.db, requireUser(req).id, req.sessionId));
  app.delete<{ Params: { id: string } }>('/api/sessions/:id', async (req) => {
    if (!revokeSession(ctx.db, requireUser(req).id, req.params.id)) throw notFound();
    return { ok: true };
  });
  app.post('/api/sessions/revoke-others', async (req) => ({ revoked: revokeOtherSessions(ctx.db, requireUser(req).id, req.sessionId) }));
}
