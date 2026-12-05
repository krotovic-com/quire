import yauzl from 'yauzl';

export interface ZipEntryInfo { name: string; size: number }

function open(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => yauzl.open(file, { lazyEntries: true, autoClose: false }, (err, zf) => (err || !zf ? reject(err ?? new Error('zip')) : resolve(zf))));
}

/** Read the central directory, optionally pulling the bytes of selected entries. */
async function walk(file: string, want: (name: string) => boolean): Promise<{ entries: ZipEntryInfo[]; data: Map<string, Buffer> }> {
  const zf = await open(file);
  const entries: ZipEntryInfo[] = [];
  const data = new Map<string, Buffer>();
  try {
    await new Promise<void>((resolve, reject) => {
      zf.on('error', reject);
      zf.on('end', () => resolve());
      zf.on('entry', (e: yauzl.Entry) => {
        if (/\/$/.test(e.fileName)) return zf.readEntry();
        entries.push({ name: e.fileName, size: e.uncompressedSize });
        if (!want(e.fileName)) return zf.readEntry();
        zf.openReadStream(e, (err, stream) => {
          if (err || !stream) return reject(err ?? new Error('zip stream'));
          const chunks: Buffer[] = [];
          stream.on('data', (c: Buffer) => chunks.push(c));
          stream.on('error', reject);
          stream.on('end', () => { data.set(e.fileName, Buffer.concat(chunks)); zf.readEntry(); });
        });
      });
      zf.readEntry();
    });
  } finally {
    zf.close();
  }
  return { entries, data };
}

export async function listZip(file: string): Promise<ZipEntryInfo[]> {
  return (await walk(file, () => false)).entries;
}

export async function readZipEntries(file: string, names: string[]): Promise<Map<string, Buffer>> {
  const set = new Set(names);
  return (await walk(file, (n) => set.has(n))).data;
}

export async function readZipEntry(file: string, name: string): Promise<Buffer | null> {
  return (await readZipEntries(file, [name])).get(name) ?? null;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
export const naturalSort = (a: string, b: string) => collator.compare(a, b);
