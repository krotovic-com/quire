import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireUser } from '../lib/auth.js';
import {
  acceptInvite, addMember, createInvite, createLibrary, deleteLibrary, getLibrary, inviteInfo, listLibraries, listMembers, removeMember, setMemberRole, updateLibrary,
} from '../services/libraries.js';

const role = z.enum(['owner', 'editor', 'reader']);
type IdParams = { id: string };

export function libraryRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;
  app.get('/api/libraries', async (req) => listLibraries(db, requireUser(req).id));
  app.post('/api/libraries', async (req) => {
    const b = z.object({ name: z.string(), color: z.string().optional(), language: z.string().nullable().optional() }).parse(req.body);
    return createLibrary(db, requireUser(req).id, b.name, b.color, b.language);
  });
  app.get<{ Params: IdParams }>('/api/libraries/:id', async (req) => getLibrary(db, requireUser(req).id, req.params.id));
  app.patch<{ Params: IdParams }>('/api/libraries/:id', async (req) => {
    const b = z.object({ name: z.string().optional(), color: z.string().optional(), language: z.string().nullable().optional() }).parse(req.body);
    return updateLibrary(db, requireUser(req).id, req.params.id, b);
  });
  app.delete<{ Params: IdParams }>('/api/libraries/:id', async (req) => {
    const orphans = deleteLibrary(db, requireUser(req).id, req.params.id);
    await Promise.all(orphans.map((id) => ctx.storage.removeBook(id)));
    return { ok: true, removedBooks: orphans.length };
  });

  app.get<{ Params: IdParams }>('/api/libraries/:id/members', async (req) => listMembers(db, requireUser(req).id, req.params.id));
  app.post<{ Params: IdParams }>('/api/libraries/:id/members', async (req) => {
    const b = z.object({ login: z.string().min(1), role }).parse(req.body);
    return addMember(db, requireUser(req).id, req.params.id, b.login, b.role);
  });
  app.patch<{ Params: IdParams & { userId: string } }>('/api/libraries/:id/members/:userId', async (req) => {
    const b = z.object({ role }).parse(req.body);
    return setMemberRole(db, requireUser(req).id, req.params.id, req.params.userId, b.role);
  });
  app.delete<{ Params: IdParams & { userId: string } }>('/api/libraries/:id/members/:userId', async (req) => {
    removeMember(db, requireUser(req).id, req.params.id, req.params.userId);
    return { ok: true };
  });

  app.post<{ Params: IdParams }>('/api/libraries/:id/invites', async (req) => {
    const b = z.object({ role: z.enum(['editor', 'reader']).default('reader') }).parse(req.body ?? {});
    return createInvite(db, requireUser(req).id, req.params.id, b.role);
  });
  app.get<{ Params: { token: string } }>('/api/invites/:token', async (req) => {
    const i = inviteInfo(db, req.params.token);
    return { libraryName: i.libraryName, role: i.role, expiresAt: i.expiresAt };
  });
  app.post<{ Params: { token: string } }>('/api/invites/:token/accept', async (req) => acceptInvite(db, requireUser(req).id, req.params.token));
}
