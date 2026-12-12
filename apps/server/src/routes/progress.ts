import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { requireUser } from '../lib/auth.js';
import { deleteDevice, deviceIdSchema, listDevices, listPositions, renameDevice, syncProgress, syncSchema } from '../services/progress.js';

/** Reading progress per device: offline-first sync, positions per book, and the devices that sync. */
export function progressRoutes(app: FastifyInstance, ctx: AppContext) {
  const { db } = ctx;
  const ua = (req: { headers: Record<string, string | string[] | undefined> }) => (typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null);

  app.post('/api/progress/sync', async (req) => {
    const u = requireUser(req);
    const b = syncSchema.parse(req.body);
    return syncProgress(db, u.id, b.deviceId, ua(req), b.items);
  });
  app.get<{ Params: { id: string } }>('/api/books/:id/positions', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return listPositions(db, requireUser(req).id, req.params.id);
  });
  app.get('/api/reading-devices', async (req) => listDevices(db, requireUser(req).id));
  app.patch<{ Params: { id: string } }>('/api/reading-devices/:id', async (req) => {
    const u = requireUser(req);
    const id = deviceIdSchema.parse(req.params.id);
    const b = z.object({ name: z.string().trim().max(60).nullable() }).parse(req.body);
    return renameDevice(db, u.id, id, b.name || null, ua(req));
  });
  app.delete<{ Params: { id: string } }>('/api/reading-devices/:id', async (req) => {
    deleteDevice(db, requireUser(req).id, req.params.id);
    return { ok: true };
  });
}
