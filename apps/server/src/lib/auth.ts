import type { FastifyReply, FastifyRequest } from 'fastify';
import type { User } from '@quire/shared';
import { HttpError } from './errors.js';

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

export function setSessionCookie(reply: FastifyReply, id: string, expires: Date, secure: boolean) {
  reply.setCookie(SESSION_COOKIE, id, { path: '/', httpOnly: true, sameSite: 'lax', secure, expires });
}
