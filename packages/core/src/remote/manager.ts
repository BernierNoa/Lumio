import {
  ProtocolError,
  type CoreConnection,
  type RemoteHostInfo,
  type RemoteHostInput,
  type RemoteHostPatch,
  type RemoteState,
  type RemoteStatus,
} from '@lumio/protocol';
import { connect } from 'node:net';
import type { Logger } from '../logger';
import type { SecretStore } from '../secrets';
import type { PackageSource, RemotePackage, RemotePackageSource } from './server-package';
import { HostKeyError, connectSsh, type SshConnector, type SshSession } from './ssh';
import { RemoteStore } from './store';
import { openTunnel, type Tunnel } from './tunnel';

/** Dossier du serveur sur la machine distante (relatif au dossier personnel). */
export const SERVER_DIR = '.lumio-server';

/** Citation POSIX sûre d'un argument de shell. */
export const shq = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

/** Exécute un script POSIX quel que soit le shell de connexion de l'utilisateur (bash, zsh, fish…). */
const sh = (script: string) => `sh -c ${shq(script)}`;

/** Exécuté par Node sur le serveur : télécharge `url`, vérifie le SHA-256, écrit `dest` (via `.part`). */
const DOWNLOAD_SCRIPT = [
  'const [base, name, dest] = process.argv.slice(1);',
  "const { createHash } = require('node:crypto');",
  "const fs = require('node:fs');",
  'const get = async (u) => {',
  '  const r = await fetch(u, { signal: AbortSignal.timeout(300000) });',
  "  if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + u);",
  '  return r;',
  '};',
  "get(base + 'SHA256SUMS.txt').then(async (s) => {",
  '  const line = (await s.text()).split(/\\r?\\n/).map((l) => l.trim().split(/\\s+\\*?/)).find((l) => l[1] === name);',
  "  if (!line) throw new Error('Paquet ' + name + ' non publié sur le flux');",
  '  const hash = line[0].toLowerCase();',
  '  const b = Buffer.from(await (await get(base + name)).arrayBuffer());',
  "  if (createHash('sha256').update(b).digest('hex') !== hash) throw new Error('SHA-256 invalide');",
  "  fs.writeFileSync(dest + '.part', b);",
  "  fs.renameSync(dest + '.part', dest);",
  '}).catch((e) => { console.error(e.message); process.exit(1); });',
].join('\n');

/** Sonde : système, Node ≥ 22 (PATH, nvm, volta, fnm, /usr) et présence de la version installée. */
export function probeScript(version: string): string {
  return [
    'echo "os=$(uname -s) arch=$(uname -m)"',
    'for n in "$(command -v node 2>/dev/null || true)" "$HOME"/.nvm/versions/node/*/bin/node "$HOME"/.volta/bin/node "$HOME"/.local/share/fnm/aliases/default/bin/node /usr/local/bin/node /usr/bin/node; do',
    '  [ -n "$n" ] && [ -x "$n" ] || continue',
    `  m=$("$n" -p 'process.versions.node.split(".")[0]' 2>/dev/null) || continue`,
    '  if [ "$m" -ge 22 ] 2>/dev/null; then echo "node=$n"; break; fi',
    'done',
    // Version exacte uniquement : un cœur d'une autre version peut refuser les messages de l'app (protocole).
    `v=""; [ -f "$HOME/${SERVER_DIR}/${version}/.installed" ] && v="${version}"`,
    '[ -n "$v" ] && echo "installed=$v"',
    'exit 0',
  ].join('\n');
}

/** Erreur réseau (port filtré, délai, connexion coupée) : un autre port peut réussir. */
const isNetworkError = (e: unknown): boolean =>
  /handshake|timed out|ETIMEDOUT|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|injoignable/i.test(
    e instanceof Error ? e.message : String(e),
  );

/** Message actionnable à la place du « Timed out while waiting for handshake » brut de ssh2. */
export function friendlyError(e: unknown, port: number, altPorts: number[]): string {
  const message = e instanceof Error ? e.message : String(e);
  if (!isNetworkError(e)) return message;
  return altPorts.length
    ? `Serveur injoignable sur les ports ${[port, ...altPorts].join(', ')} depuis ce réseau (filtré ?). Essaie un autre réseau ou un autre port.`
    : `Port ${port} injoignable depuis ce réseau (souvent filtré en université ou en entreprise). Ajoute un port de repli (ex. 443) dans les réglages du serveur, ou change de réseau.`;
}

export function parseProbe(out: string): {
  os: string;
  arch: string;
  node?: string;
  /** Version déjà installée et utilisable (exacte). */
  installed?: string;
} {
  const os = /os=(\S+)/.exec(out)?.[1] ?? '';
  const arch = /arch=(\S+)/.exec(out)?.[1] ?? '';
  const node = /^node=(.+)$/m.exec(out)?.[1]?.trim();
  const installed = /^installed=([\w.-]+)$/m.exec(out)?.[1];
  return { os, arch, ...(node ? { node } : {}), ...(installed ? { installed } : {}) };
}

interface Live {
  session: SshSession;
  tunnel: Tunnel;
  connection: CoreConnection;
  version: string;
}

export interface RemoteManagerOptions {
  dataDir: string;
  secrets: SecretStore;
  /** Version de l'app : le cœur distant installé est exactement celle-ci. */
  version: string;
  packageSource: PackageSource;
  /** Paquet que le serveur télécharge lui-même (plus rapide, rien ne transite par l'app) ; repli : envoi SFTP. */
  remotePackage?: RemotePackageSource;
  connector?: SshConnector;
  logger?: Logger;
}

/**
 * Connexions aux serveurs distants, gérées par le cœur LOCAL : SSH (clé d'hôte vérifiée), installation du cœur
 * distant à la version de l'app, lancement détaché (les sessions continuent si Lumio se ferme), tunnel local.
 */
export class RemoteManager {
  readonly store: RemoteStore;
  private readonly live = new Map<string, Live>();
  private readonly pending = new Map<string, Promise<Live>>();
  private readonly statuses = new Map<string, RemoteStatus>();
  private readonly listeners = new Set<(s: RemoteStatus) => void>();
  private readonly connector: SshConnector;

  constructor(private readonly o: RemoteManagerOptions) {
    if (!/^[\w.-]+$/.test(o.version)) throw new Error(`Version invalide : ${o.version}`);
    this.store = new RemoteStore(o.dataDir, o.secrets);
    this.connector = o.connector ?? connectSsh;
  }

  subscribe(l: (s: RemoteStatus) => void): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  /**
   * Le serveur télécharge le paquet depuis le flux public et vérifie son SHA-256 avec son propre Node.
   * Faux (sans erreur) si ce n'est pas possible : pas de flux, serveur sans accès réseau, etc.
   */
  private async downloadOnServer(
    session: SshSession,
    id: string,
    version: string,
    node: string,
    archive: string,
  ): Promise<boolean> {
    let pkg: RemotePackage | null = null;
    try {
      pkg = (await this.o.remotePackage?.(version)) ?? null;
    } catch (e) {
      this.o.logger?.warn('flux du paquet serveur indisponible', { error: String(e) });
    }
    if (!pkg) return false;
    this.status(id, 'installing', 'Téléchargement du serveur Lumio sur le serveur…');
    const r = await session.exec(
      sh(
        `${shq(node)} -e ${shq(DOWNLOAD_SCRIPT)} ${shq(pkg.base)} ${shq(pkg.name)} "$HOME/${archive}"`,
      ),
    );
    if (r.code === 0) return true;
    this.o.logger?.warn('téléchargement sur le serveur impossible, envoi par SFTP', {
      error: lastLine(r.stderr || r.stdout),
    });
    return false;
  }

  private status(id: string, state: RemoteState, message?: string): void {
    const s: RemoteStatus = { id, state, ...(message ? { message } : {}) };
    this.statuses.set(id, s);
    for (const l of this.listeners) l(s);
  }

  async list(): Promise<{ remotes: RemoteHostInfo[]; statuses: RemoteStatus[] }> {
    const remotes = await this.store.list();
    return {
      remotes,
      statuses: remotes.map((r) => this.statuses.get(r.id) ?? { id: r.id, state: 'disconnected' }),
    };
  }

  add(input: RemoteHostInput) {
    return this.store.add(input);
  }

  async update(id: string, patch: RemoteHostPatch) {
    const r = await this.store.update(id, patch);
    await this.disconnect(id); // nouveaux paramètres : la prochaine connexion les prend
    return r;
  }

  async remove(id: string): Promise<void> {
    await this.disconnect(id);
    await this.store.remove(id);
    this.statuses.delete(id);
  }

  /** Idempotent : renvoie la connexion existante si elle est encore ouverte. */
  async connect(
    id: string,
    trustFingerprint?: string,
  ): Promise<{ connection: CoreConnection; version: string }> {
    this.store.get(id);
    const existing = this.live.get(id);
    if (existing) return { connection: existing.connection, version: existing.version };
    let p = this.pending.get(id);
    if (!p) {
      p = this.open(id, trustFingerprint).finally(() => this.pending.delete(id));
      this.pending.set(id, p);
    }
    const l = await p;
    return { connection: l.connection, version: l.version };
  }

  private reachable(host: string, port: number): Promise<boolean> {
    return new Promise((resolve) => {
      const s = connect({ host, port });
      const done = (ok: boolean) => {
        s.destroy();
        resolve(ok);
      };
      s.setTimeout(4000, () => done(false));
      s.once('connect', () => done(true));
      s.once('error', () => done(false));
    });
  }

  private async open(id: string, trust?: string): Promise<Live> {
    const r = this.store.get(id);
    const { version } = this.o;
    this.status(id, 'connecting', `Connexion SSH à ${r.host}…`);
    let session: SshSession | undefined;
    try {
      const secret = await this.store.secret(id).catch(() => undefined);
      try {
        const ports = [r.port, ...r.altPorts.filter((p) => p !== r.port)];
        let last: unknown;
        for (const port of ports) {
          // Plusieurs ports : on écarte vite ceux que le réseau ne laisse pas passer.
          if (ports.length > 1 && !(await this.reachable(r.host, port))) {
            last = new Error('injoignable');
            continue;
          }
          try {
            session = await this.connector(
              {
                host: r.host,
                port,
                username: r.username,
                auth: r.auth,
                ...(r.keyPath ? { keyPath: r.keyPath } : {}),
                ...(secret ? { secret } : {}),
              },
              (fp) => fp === r.fingerprint || (!!trust && fp === trust),
            );
            if (port !== r.port) this.o.logger?.info('port de repli utilisé', { port });
            break;
          } catch (e) {
            last = e;
            if (!isNetworkError(e)) throw e;
          }
        }
        if (!session) throw last;
      } catch (e) {
        if (e instanceof HostKeyError) {
          const changed = !!r.fingerprint;
          throw new ProtocolError(
            changed ? 'host_key_changed' : 'host_key_unknown',
            changed
              ? "La clé d'hôte du serveur a changé : connexion refusée"
              : "Première connexion : confirme l'empreinte du serveur",
            { fingerprint: e.fingerprint, ...(changed ? { expected: r.fingerprint } : {}) },
          );
        }
        throw e;
      }
      if (session.fingerprint !== r.fingerprint) this.store.trust(id, session.fingerprint);

      const probe = parseProbe((await session.exec(sh(probeScript(version)))).stdout);
      if (probe.os !== 'Linux' || probe.arch !== 'x86_64')
        throw new Error(
          `Système non pris en charge : ${probe.os || '?'} ${probe.arch || '?'} (Linux x86_64 requis)`,
        );
      if (!probe.node) throw new Error('Node.js 22 ou plus est requis sur le serveur');
      const dir = `$HOME/${SERVER_DIR}/${probe.installed ?? version}`;

      if (!probe.installed) {
        await session.exec(sh(`mkdir -p "$HOME/${SERVER_DIR}"`));
        const archive = `${SERVER_DIR}/${version}.tar.gz`;
        if (!(await this.downloadOnServer(session, id, version, probe.node, archive))) {
          this.status(id, 'installing', 'Envoi du serveur Lumio…');
          await session.upload(await this.o.packageSource(version), archive);
        }
        this.status(id, 'installing', 'Installation sur le serveur (Claude Code compris)…');
        const inst = await session.exec(
          sh(
            `set -e; rm -rf "${dir}"; mkdir -p "${dir}"; tar -xzf "$HOME/${archive}" -C "${dir}"; rm -f "$HOME/${archive}"; sh "${dir}/server/install.sh" ${shq(probe.node)}`,
          ),
        );
        if (inst.code !== 0)
          throw new Error(`Installation impossible : ${lastLine(inst.stderr || inst.stdout)}`);
      }

      this.status(id, 'starting', 'Démarrage du cœur distant…');
      const start = await session.exec(sh(`sh "${dir}/server/start.sh" ${shq(probe.node)}`));
      const state = /\{.*"port":\s*(\d+).*\}/.exec(start.stdout);
      if (start.code !== 0 || !state?.[1])
        throw new Error(`Démarrage impossible : ${lastLine(start.stderr || start.stdout)}`);
      const token = (await session.exec(sh(`cat "$HOME/${SERVER_DIR}/data/token"`))).stdout.trim();
      if (token.length < 16) throw new Error('Jeton du cœur distant illisible');

      const s = session;
      const tunnel = await openTunnel((p) => s.forward(p), Number(state[1]));
      const live: Live = {
        session: s,
        tunnel,
        version,
        connection: { url: `ws://127.0.0.1:${tunnel.port}`, token, engine: 'claude' },
      };
      this.live.set(id, live);
      s.onClose(() => {
        if (this.live.get(id) !== live) return;
        this.live.delete(id);
        void tunnel.close();
        this.status(id, 'disconnected', 'Connexion SSH fermée');
      });
      this.status(id, 'connected', `Connecté à ${r.host}`);
      this.o.logger?.info('serveur distant connecté', { host: r.host });
      return live;
    } catch (e) {
      session?.close();
      const message = friendlyError(e, r.port, r.altPorts);
      this.status(id, 'error', message);
      if (e instanceof ProtocolError) throw e;
      throw new ProtocolError('remote_error', message);
    }
  }

  async disconnect(id: string): Promise<void> {
    const l = this.live.get(id);
    if (!l) return;
    this.live.delete(id);
    await l.tunnel.close();
    l.session.close();
    this.status(id, 'disconnected');
  }

  /** Arrête le cœur distant (et donc ses sessions), puis ferme la connexion. */
  async stopServer(id: string): Promise<void> {
    await this.connect(id);
    const l = this.live.get(id);
    if (l) {
      await l.session.exec(
        sh(
          `f="$HOME/${SERVER_DIR}/data/server.json"; pid=$(sed -n 's/.*"pid":[ ]*\\([0-9]*\\).*/\\1/p' "$f" 2>/dev/null); [ -n "$pid" ] && kill "$pid" 2>/dev/null; rm -f "$f"; exit 0`,
        ),
      );
    }
    await this.disconnect(id);
  }

  async dispose(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.disconnect(id)));
  }
}

const lastLine = (s: string) =>
  s.trim().split(/\r?\n/).filter(Boolean).at(-1)?.slice(0, 500) ?? 'erreur inconnue';
