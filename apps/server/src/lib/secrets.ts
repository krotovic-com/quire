import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PREFIX = 'enc:v1:';

/**
 * Encrypts credentials saved in Settings (AES-256-GCM), so a copied database file alone does not
 * reveal them. The key is QUIRE_SECRET_KEY when set, otherwise a random key kept in
 * `<data dir>/secret.key`, created the first time something is saved.
 */
export class SecretBox {
  private key: Buffer | null = null;
  constructor(private dataDir: string, private envKey: string | undefined) {}

  private file() { return path.join(this.dataDir, 'secret.key'); }

  private getKey(create: boolean): Buffer | null {
    if (this.key) return this.key;
    if (this.envKey) return (this.key = crypto.createHash('sha256').update(this.envKey).digest());
    try {
      const raw = fs.readFileSync(this.file(), 'utf8').trim();
      const k = Buffer.from(raw, 'base64');
      if (k.length === 32) return (this.key = k);
    } catch { /* not there yet */ }
    if (!create) return null;
    const k = crypto.randomBytes(32);
    fs.writeFileSync(this.file(), k.toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
    return (this.key = k);
  }

  seal(plain: string): string {
    const key = this.getKey(true)!;
    const iv = crypto.randomBytes(12);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return PREFIX + [iv, c.getAuthTag(), ct].map((b) => b.toString('base64')).join(':');
  }

  /** The plain text, or null when it can't be decrypted (the key changed or went missing). */
  open(sealed: string): string | null {
    if (!sealed.startsWith(PREFIX)) return null;
    const key = this.getKey(false);
    if (!key) return null;
    try {
      const [iv, tag, ct] = sealed.slice(PREFIX.length).split(':').map((s) => Buffer.from(s, 'base64'));
      const d = crypto.createDecipheriv('aes-256-gcm', key, iv!);
      d.setAuthTag(tag!);
      return Buffer.concat([d.update(ct!), d.final()]).toString('utf8');
    } catch {
      return null;
    }
  }
}
