import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Permission, User } from '@quire/shared';
import { forbidden, HttpError } from './errors.js';

export const SESSION_COOKIE = 'quire_session';

declare module 'fastify' {
  interface FastifyRequest {
    user: User | null;
    sessionId: string | null;
  }
}

export function requireUser(req: FastifyRequest): User {
  if (!req.user) throw new HttpError(401, 'Please sign in.');
  return req.user;
}

/** The signed-in user, if one of their groups allows `permission`. */
export function requirePermission(req: FastifyRequest, permission: Permission, message = 'Only an administrator can change this.'): User {
  const u = requireUser(req);
  if (!u.permissions.includes(permission)) throw forbidden(message);
  return u;
}

export function setSessionCookie(reply: FastifyReply, id: string, expires: Date, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, id, { path: '/', httpOnly: true, sameSite: 'lax', secure, expires });
}
