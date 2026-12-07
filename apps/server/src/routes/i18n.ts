import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { UI_LANGUAGE_RE } from '@quire/shared';
import type { AppContext } from '../context.js';
import { requireUser } from '../lib/auth.js';
import { badRequest, forbidden } from '../lib/errors.js';
import { defaultLanguage, getAdminSettings, saveAdminSettings } from '../services/appSettings.js';
import type { UiTranslations } from '../services/uiTranslations.js';

export function i18nRoutes(app: FastifyInstance, ctx: AppContext, ui: UiTranslations) {
  /**
   * UI strings for one language. Signed-out visitors may only ask for the server default (the
   * sign-in page needs it); anything else needs an account, since a new language costs AI calls.
   */
  app.get<{ Params: { lang: string } }>('/api/i18n/:lang', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req) => {
    const lang = req.params.lang;
    if (!UI_LANGUAGE_RE.test(lang)) throw badRequest('Unsupported language.');
    if (lang !== defaultLanguage(ctx)) requireUser(req);
    return ui.get(lang);
  });

  const requireAdmin = (req: Parameters<typeof requireUser>[0]) => {
    const u = requireUser(req);
    if (!u.isAdmin) throw forbidden('Only an administrator can change this.');
    return u;
  };

  app.get('/api/admin/settings', async (req) => {
    requireAdmin(req);
    return getAdminSettings(ctx);
  });

  app.patch('/api/admin/settings', async (req) => {
    requireAdmin(req);
    const patch = z.object({ defaultLanguage: z.string().regex(UI_LANGUAGE_RE) }).partial().parse(req.body);
    const next = saveAdminSettings(ctx, patch);
    // Have the new default ready before signed-out visitors ask for it.
    ui.ensure(next.defaultLanguage);
    return next;
  });
}
