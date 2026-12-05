import crypto from 'node:crypto';

export const newId = () => crypto.randomUUID();
export const newToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const nowIso = () => new Date().toISOString();
