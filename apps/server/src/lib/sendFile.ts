import fs from 'node:fs';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { notFound } from './errors.js';

/** Stream a file with HTTP Range support (PDF viewers and big comics need it). */
export async function sendFile(req: FastifyRequest, reply: FastifyReply, file: string, mime: string, opts: { downloadName?: string; maxAge?: number } = {}) {
  const stat = await fs.promises.stat(file).catch(() => null);
  if (!stat) throw notFound('File is missing');
  reply.header('Accept-Ranges', 'bytes');
  reply.header('Content-Type', mime);
  reply.header('Cache-Control', `private, max-age=${opts.maxAge ?? 0}`);
  if (opts.downloadName) reply.header('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(opts.downloadName)}`);
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : stat.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : stat.size - 1;
    start = Math.max(0, start);
    end = Math.min(end, stat.size - 1);
    if (start > end) {
      reply.code(416).header('Content-Range', `bytes */${stat.size}`);
      return reply.send();
    }
    reply.code(206).header('Content-Range', `bytes ${start}-${end}/${stat.size}`).header('Content-Length', end - start + 1);
    return reply.send(fs.createReadStream(file, { start, end }));
  }
  reply.header('Content-Length', stat.size);
  return reply.send(fs.createReadStream(file));
}
