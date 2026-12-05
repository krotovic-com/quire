import fs from 'node:fs';
import path from 'node:path';

/** Files live under dataDir: books/<id>/<file>, covers/<id>.jpg, comics/<id>/<page>, tmp/. */
export class Storage {
  constructor(public root: string) {
    for (const d of ['books', 'covers', 'comics', 'tmp']) fs.mkdirSync(path.join(root, d), { recursive: true });
  }
  tmpPath(name: string) { return path.join(this.root, 'tmp', name); }
  bookDir(id: string) { return path.join(this.root, 'books', id); }
  coverPath(id: string) { return path.join(this.root, 'covers', `${id}.jpg`); }
  coverThumbPath(id: string) { return path.join(this.root, 'covers', `${id}.thumb.jpg`); }
  comicDir(id: string) { return path.join(this.root, 'comics', id); }

  async moveIntoBook(id: string, src: string, fileName: string): Promise<string> {
    const dir = this.bookDir(id);
    await fs.promises.mkdir(dir, { recursive: true });
    const safe = fileName.replace(/[^\p{L}\p{N}._ -]+/gu, '_').slice(-180) || 'book';
    const dest = path.join(dir, safe);
    await fs.promises.rename(src, dest).catch(async () => {
      await fs.promises.copyFile(src, dest);
      await fs.promises.rm(src, { force: true });
    });
    return path.relative(this.root, dest);
  }
  abs(rel: string) { return path.join(this.root, rel); }
  async removeBook(id: string) {
    await Promise.all([
      fs.promises.rm(this.bookDir(id), { recursive: true, force: true }),
      fs.promises.rm(this.comicDir(id), { recursive: true, force: true }),
      fs.promises.rm(this.coverPath(id), { force: true }),
      fs.promises.rm(this.coverThumbPath(id), { force: true }),
    ]);
  }
}
