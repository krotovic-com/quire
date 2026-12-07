import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CLEANUP_CHECKS } from '@quire/shared';
import type { AppContext } from '../context.js';
import { requirePermission } from '../lib/auth.js';
import { requireRole } from '../services/libraries.js';
import { applyAll, applySuggestion, cleanupState, dismissSuggestion, startCleanup } from '../services/cleanup.js';

type IdParams = { id: string };
const FIELDS = ['title', 'subtitle', 'authors', 'series', 'seriesIndex', 'isbn', 'publisher', 'publishedYear', 'language', 'description', 'subjects', 'pageCount'] as const;

export function cleanupRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Cleaning up needs the permission and edit rights in the library. */
  const allowed = (req: FastifyRequest<{ Params: IdParams }>) => {
    const u = requirePermission(req, 'library.cleanup', 'You are not allowed to clean up libraries.');
    requireRole(ctx.db, u.id, req.params.id, 'editor');
    return u;
  };

  app.get<{ Params: IdParams }>('/api/libraries/:id/cleanup', async (req) => cleanupState(ctx, allowed(req).id, req.params.id));

  app.post<{ Params: IdParams }>('/api/libraries/:id/cleanup/scan', async (req) => {
    const u = allowed(req);
    const b = z.object({ checks: z.array(z.enum(CLEANUP_CHECKS)).max(CLEANUP_CHECKS.length), useAi: z.boolean().default(true) }).parse(req.body ?? {});
    return startCleanup(ctx, u.id, req.params.id, [...new Set(b.checks)], b.useAi);
  });

  app.post<{ Params: IdParams & { sid: string } }>('/api/libraries/:id/cleanup/suggestions/:sid/apply', async (req) => {
    const u = allowed(req);
    const b = z.object({
      canonical: z.string().max(300).optional(),
      variants: z.array(z.string().max(300)).max(500).optional(),
      fields: z.array(z.enum(FIELDS)).max(FIELDS.length).optional(),
      cover: z.boolean().optional(),
    }).parse(req.body ?? {});
    const changed = await applySuggestion(ctx, req.params.id, req.params.sid, b);
    return { changed, state: cleanupState(ctx, u.id, req.params.id) };
  });

  app.post<{ Params: IdParams & { sid: string } }>('/api/libraries/:id/cleanup/suggestions/:sid/dismiss', async (req) => {
    const u = allowed(req);
    dismissSuggestion(ctx, req.params.id, req.params.sid);
    return cleanupState(ctx, u.id, req.params.id);
  });

  app.post<{ Params: IdParams }>('/api/libraries/:id/cleanup/apply-all', async (req) => {
    const u = allowed(req);
    const changed = await applyAll(ctx, req.params.id);
    return { changed, state: cleanupState(ctx, u.id, req.params.id) };
  });
}
