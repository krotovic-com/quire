import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { PERMISSIONS } from '@quire/shared';
import type { AppContext } from '../context.js';
import { requirePermission } from '../lib/auth.js';
import { createUser } from '../services/users.js';
import { createLibrary } from '../services/libraries.js';
import { defaultLanguage } from '../services/appSettings.js';
import { createGroup, deleteGroup, deleteUser, listGroups, listUsers, managedUser, checkGroups, updateGroup, updateUser } from '../services/admin.js';
import { listServices, saveService } from '../services/serviceSettings.js';

const permission = z.enum(PERMISSIONS);

/** Users, groups and service credentials. Each needs a permission from one of the person's groups. */
export function adminRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;
  const users = (req: Parameters<typeof requirePermission>[0]) => requirePermission(req, 'users.manage');
  const settings = (req: Parameters<typeof requirePermission>[0]) => requirePermission(req, 'settings.manage');

  // ---- Users ----
  app.get('/api/admin/users', async (req) => {
    users(req);
    return listUsers(db);
  });

  app.post('/api/admin/users', async (req) => {
    users(req);
    const b = z.object({
      username: z.string(), password: z.string(), displayName: z.string().max(80).optional(), email: z.string().nullish(), groupIds: z.array(z.string()).default([]),
    }).parse(req.body);
    checkGroups(db, b.groupIds);
    const created = await createUser(db, b);
    createLibrary(db, created.id, ctx.ui?.text(defaultLanguage(ctx), 'library.defaultName') ?? 'My books');
    return managedUser(db, created.id);
  });

  app.patch<{ Params: { id: string } }>('/api/admin/users/:id', async (req) => {
    users(req);
    const b = z.object({
      displayName: z.string().max(80).optional(), email: z.string().nullish(), groupIds: z.array(z.string()).optional(), password: z.string().max(200).optional(),
    }).parse(req.body);
    return updateUser(db, req.params.id, b);
  });

  app.delete<{ Params: { id: string } }>('/api/admin/users/:id', async (req) => {
    const me = users(req);
    deleteUser(db, me.id, req.params.id);
    return { ok: true };
  });

  // ---- Groups ----
  app.get('/api/admin/groups', async (req) => {
    users(req);
    return listGroups(db);
  });

  app.post('/api/admin/groups', async (req) => {
    users(req);
    const b = z.object({ name: z.string(), description: z.string().max(300).optional(), permissions: z.array(permission).default([]) }).parse(req.body);
    return createGroup(db, b);
  });

  app.patch<{ Params: { id: string } }>('/api/admin/groups/:id', async (req) => {
    users(req);
    const b = z.object({ name: z.string().optional(), description: z.string().max(300).optional(), permissions: z.array(permission).optional(), memberIds: z.array(z.string()).optional() }).parse(req.body);
    return updateGroup(db, req.params.id, b);
  });

  app.delete<{ Params: { id: string } }>('/api/admin/groups/:id', async (req) => {
    users(req);
    deleteGroup(db, req.params.id);
    return { ok: true };
  });

  // ---- Metadata and translation services ----
  app.get('/api/admin/services', async (req) => {
    settings(req);
    return listServices(ctx);
  });

  app.patch<{ Params: { id: string } }>('/api/admin/services/:id', async (req) => {
    settings(req);
    const b = z.record(z.string(), z.string().nullable()).parse(req.body);
    return saveService(ctx, req.params.id, b);
  });
}
