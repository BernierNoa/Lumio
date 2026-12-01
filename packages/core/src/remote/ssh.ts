import type { RemoteAuth } from '@lumio/protocol';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import type { Duplex } from 'node:stream';
import type { ConnectConfig } from 'ssh2';

/** Cible SSH résolue (secret déjà lu dans le SecretStore, jamais journalisé). */
export interface SshTarget {
  host: string;
  port: number;
  username: string;
  auth: RemoteAuth;
  keyPath?: string;
  secret?: string;
}

export interface ExecResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Session SSH ouverte : commandes, envoi de fichier, redirection de port. */
export interface SshSession {
  /** Empreinte de la clé d'hôte présentée (`SHA256:…`, format OpenSSH). */
  readonly fingerprint: string;
  exec(command: string): Promise<ExecResult>;
  /** Envoie un fichier local ; `remotePath` est relatif au dossier personnel distant. */
  upload(localPath: string, remotePath: string): Promise<void>;
  /** Flux vers 127.0.0.1:`port` de la machine distante. */
  forward(port: number): Promise<Duplex>;
  onClose(listener: () => void): void;
  close(): void;
}

/** Erreur de clé d'hôte : l'empreinte n'est pas celle attendue (ou aucune n'est encore approuvée). */
export class HostKeyError extends Error {
  constructor(
    readonly fingerprint: string,
    readonly expected: string | undefined,
  ) {
    super(expected ? "La clé d'hôte du serveur a changé" : "Clé d'hôte inconnue");
    this.name = 'HostKeyError';
  }
}

/**
 * Ouvre une session. `verify` reçoit l'empreinte de la clé d'hôte et décide (premier usage : confirmation de
 * l'utilisateur ; ensuite : égalité stricte avec l'empreinte enregistrée).
 */
export type SshConnector = (
  target: SshTarget,
  verify: (fingerprint: string) => boolean,
) => Promise<SshSession>;

export const fingerprintOf = (key: Buffer): string =>
  `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`;

export const expandHome = (p: string): string =>
  p === '~' || p.startsWith('~/') || p.startsWith('~\\') ? homedir() + p.slice(1) : p;

function agentSocket(): string {
  if (process.platform === 'win32') return '\\\\.\\pipe\\openssh-ssh-agent';
  const sock = process.env['SSH_AUTH_SOCK'];
  if (!sock) throw new Error('Agent SSH introuvable (SSH_AUTH_SOCK absent)');
  return sock;
}

function authConfig(t: SshTarget): Partial<ConnectConfig> {
  switch (t.auth) {
    case 'key': {
      let privateKey: Buffer;
      try {
        privateKey = readFileSync(expandHome(t.keyPath ?? ''));
      } catch {
        throw new Error(`Clé privée illisible : ${t.keyPath ?? '(aucune)'}`);
      }
      return { privateKey, ...(t.secret ? { passphrase: t.secret } : {}) };
    }
    case 'agent':
      return { agent: agentSocket() };
    case 'password':
      if (!t.secret) throw new Error('Mot de passe non enregistré');
      return { password: t.secret, tryKeyboard: true };
  }
}

/** Implémentation réelle (ssh2, JavaScript pur : fonctionne sous Windows sans OpenSSH). */
export const connectSsh: SshConnector = async (target, verify) => {
  const { Client } = await import('ssh2'); // import différé : inutile tant qu'aucun serveur distant n'est utilisé
  return new Promise((resolve, reject) => {
    const client = new Client();
    let fingerprint = '';
    let rejected: HostKeyError | undefined;
    let ready = false;
    const closeListeners = new Set<() => void>();

    client.on('keyboard-interactive', (_n, _i, _l, prompts, finish) => {
      finish(prompts.map(() => target.secret ?? ''));
    });
    client.on('ready', () => {
      ready = true;
      resolve({
        fingerprint,
        exec: (command) =>
          new Promise((res, rej) => {
            client.exec(command, (err, stream) => {
              if (err) return rej(err);
              let stdout = '';
              let stderr = '';
              stream.on('data', (d: Buffer) => (stdout += d.toString('utf8')));
              stream.stderr.on('data', (d: Buffer) => (stderr += d.toString('utf8')));
              stream.on('close', (code: number | null) => res({ code, stdout, stderr }));
            });
          }),
        upload: (localPath, remotePath) =>
          new Promise((res, rej) => {
            client.sftp((err, sftp) => {
              if (err) return rej(err);
              sftp.fastPut(localPath, remotePath, (e) => {
                sftp.end();
                if (e) rej(e);
                else res();
              });
            });
          }),
        forward: (port) =>
          new Promise((res, rej) => {
            client.forwardOut('127.0.0.1', 0, '127.0.0.1', port, (err, stream) =>
              err ? rej(err) : res(stream),
            );
          }),
        onClose: (l) => void closeListeners.add(l),
        close: () => client.end(),
      });
    });
    client.on('error', (e) => {
      if (!ready) reject(rejected ?? e);
    });
    client.on('close', () => {
      if (!ready) reject(rejected ?? new Error('Connexion SSH fermée'));
      for (const l of closeListeners) l();
    });

    let config: ConnectConfig;
    try {
      config = {
        host: target.host,
        port: target.port,
        username: target.username,
        readyTimeout: 20_000,
        keepaliveInterval: 15_000,
        keepaliveCountMax: 4,
        hostVerifier: (key: Buffer) => {
          fingerprint = fingerprintOf(key);
          if (verify(fingerprint)) return true;
          rejected = new HostKeyError(fingerprint, undefined);
          return false;
        },
        ...authConfig(target),
      };
    } catch (e) {
      return reject(e);
    }
    client.connect(config);
  });
};
