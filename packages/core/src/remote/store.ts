import {
  ProtocolError,
  RemoteHostInput,
  type RemoteHostInfo,
  type RemoteHostPatch,
} from '@lumio/protocol';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { SecretStore } from '../secrets';

const Stored = z.object({
  id: z.string(),
  name: z.string(),
  host: z.string(),
  port: z.number().int(),
  altPorts: z.array(z.number().int()).default([]),
  username: z.string(),
  auth: z.enum(['key', 'agent', 'password']),
  keyPath: z.string().optional(),
  fingerprint: z.string().optional(),
});
type Stored = z.infer<typeof Stored>;

const secretKey = (id: string) => `remote:${id}`;

/**
 * Serveurs enregistrés : `<dataDir>/remotes.json` (aucun secret), mot de passe / phrase de passe dans le
 * SecretStore (safeStorage côté Electron).
 */
export class RemoteStore {
  private items: Stored[] = [];
  private readonly file: string | undefined;

  constructor(
    dataDir: string,
    private readonly secrets: SecretStore,
  ) {
    this.file = dataDir === ':memory:' ? undefined : join(dataDir, 'remotes.json');
    if (this.file && existsSync(this.file)) {
      try {
        this.items = z.array(Stored).parse(JSON.parse(readFileSync(this.file, 'utf8')));
      } catch {
        this.items = []; // fichier illisible : on repart de zéro plutôt que de bloquer le cœur
      }
    }
  }

  private save(): void {
    if (!this.file) return;
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.items, null, 2), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  private async info(s: Stored): Promise<RemoteHostInfo> {
    const secret = await this.secrets.get(secretKey(s.id)).catch(() => undefined);
    return { ...s, hasSecret: !!secret };
  }

  get(id: string): Stored {
    const s = this.items.find((r) => r.id === id);
    if (!s) throw new ProtocolError('unknown_remote', 'Serveur inconnu');
    return s;
  }

  secret(id: string): Promise<string | undefined> {
    return this.secrets.get(secretKey(id));
  }

  list(): Promise<RemoteHostInfo[]> {
    return Promise.all(this.items.map((s) => this.info(s)));
  }

  async add(input: RemoteHostInput): Promise<RemoteHostInfo> {
    const r = RemoteHostInput.parse(input);
    const s: Stored = {
      id: randomUUID(),
      name: r.name,
      host: r.host,
      port: r.port,
      altPorts: r.altPorts,
      username: r.username,
      auth: r.auth,
      ...(r.keyPath ? { keyPath: r.keyPath } : {}),
    };
    if (r.secret) await this.secrets.set(secretKey(s.id), r.secret);
    this.items.push(s);
    this.save();
    return this.info(s);
  }

  async update(id: string, patch: RemoteHostPatch): Promise<RemoteHostInfo> {
    const s = this.get(id);
    const { secret, ...fields } = patch;
    const next: Stored = { ...s, ...fields };
    // Changer d'hôte ou de port invalide l'empreinte approuvée : nouvelle confirmation requise.
    if (next.host !== s.host || next.port !== s.port) delete next.fingerprint;
    if (next.auth === 'key' && !next.keyPath)
      throw new ProtocolError('invalid_message', 'Chemin de clé requis');
    if (secret === null) await this.secrets.delete(secretKey(id));
    else if (secret !== undefined) await this.secrets.set(secretKey(id), secret);
    this.items = this.items.map((r) => (r.id === id ? next : r));
    this.save();
    return this.info(next);
  }

  trust(id: string, fingerprint: string): void {
    this.items = this.items.map((r) => (r.id === id ? { ...r, fingerprint } : r));
    this.save();
  }

  async remove(id: string): Promise<void> {
    this.get(id);
    await this.secrets.delete(secretKey(id)).catch(() => undefined);
    this.items = this.items.filter((r) => r.id !== id);
    this.save();
  }
}
