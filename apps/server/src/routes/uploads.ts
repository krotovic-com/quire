import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../context.js';
import { requireUser } from '../lib/auth.js';
import { badRequest, notFound } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { requireRole } from '../services/libraries.js';
import { createJob, detectFormat, getJobRow, jobMessage, toJob, type JobQueue } from '../metadata/pipeline.js';

export function uploadRoutes(app: FastifyInstance, ctx: AppContext, queue: JobQueue) {
  const { db } = ctx;

  app.post<{ Querystring: { libraryId?: string } }>('/api/uploads', async (req) => {
    const u = requireUser(req);
    const libraryId = req.query.libraryId;
    if (!libraryId) throw badRequest('Choose a library to add to.');
    requireRole(db, u.id, libraryId, 'editor');
    const jobs = [];
    for await (const part of req.files()) {
      const name = part.filename || 'upload';
      if (!detectFormat(name)) {
        part.file.resume();
        jobs.push({ fileName: name, error: 'Unsupported file type. Use EPUB, PDF, CBZ or CBR.' });
        continue;
      }
      const tmp = ctx.storage.tmpPath(`${newId()}`);
      await pipeline(part.file, fs.createWriteStream(tmp));
      if (part.file.truncated) {
        await fs.promises.rm(tmp, { force: true });
        jobs.push({ fileName: name, error: 'File is too large.' });
        continue;
      }
      const size = (await fs.promises.stat(tmp)).size;
      const job = createJob(ctx, u.id, libraryId, name, size, tmp);
      queue.push(job.id);
      jobs.push(job);
    }
    return { jobs };
  });

  app.get('/api/uploads', async (req) => {
    const u = requireUser(req);
    const rows = db.prepare('SELECT * FROM upload_jobs WHERE user_id = ? ORDER BY created_at DESC LIMIT 100').all(u.id) as Parameters<typeof toJob>[0][];
    return rows.map(toJob);
  });

  /** "Keep both": import a file that was flagged as a duplicate. */
  app.post<{ Params: { id: string } }>('/api/uploads/:id/keep', async (req) => {
    const u = requireUser(req);
    const row = getJobRow(ctx, req.params.id);
    if (!row || row.user_id !== u.id) throw notFound('Upload not found');
    if (row.status !== 'duplicate' || !row.temp_path) throw badRequest('Only duplicates can be kept.');
    const msg = jobMessage({ key: 'upload.msg.waiting' });
    db.prepare("UPDATE upload_jobs SET status = 'queued', message = ?, message_parts = ?, duplicate_of = NULL WHERE id = ?").run(msg.message, msg.message_parts, row.id);
    queue.push(row.id, true);
    return toJob(getJobRow(ctx, row.id)!);
  });

  /** Dismiss from the queue (and throw away an unimported file). */
  app.delete<{ Params: { id: string } }>('/api/uploads/:id', async (req) => {
    const u = requireUser(req);
    const row = getJobRow(ctx, req.params.id);
    if (!row || row.user_id !== u.id) throw notFound('Upload not found');
    if (row.status === 'queued' || row.status === 'processing') throw badRequest('Wait until this file has been read.');
    if (row.temp_path) await fs.promises.rm(row.temp_path, { force: true });
    db.prepare('DELETE FROM upload_jobs WHERE id = ?').run(row.id);
    return { ok: true };
  });

  app.delete('/api/uploads', async (req) => {
    const u = requireUser(req);
    db.prepare("DELETE FROM upload_jobs WHERE user_id = ? AND status IN ('matched','failed','review') ").run(u.id);
    return { ok: true };
  });
}
