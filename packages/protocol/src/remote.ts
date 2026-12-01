import { z } from 'zod';
import { CoreConnection } from './bootstrap';

/**
 * Serveurs distants (Phase 10). Le cœur LOCAL se connecte en SSH à une machine (VPS), y installe et lance un cœur
 * Lumio (`~/.lumio-server`), puis ouvre un tunnel 127.0.0.1 → cœur distant. L'interface s'y branche comme au cœur
 * local : projets, sessions, terminal et fichiers sont alors ceux du serveur.
 */

/** Nom d'hôte DNS ou adresse IP (pas d'espace, pas de schéma, pas d'utilisateur). */
const HostName = z
  .string()
  .trim()
  .min(1)
  .max(253)
  .regex(/^[A-Za-z0-9.:_[\]-]+$/, 'hôte invalide (nom DNS ou adresse IP)');
const UserName = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9._-]+$/, 'utilisateur invalide');

/** Authentification : clé privée (fichier local), agent SSH, ou mot de passe. */
export const RemoteAuth = z.enum(['key', 'agent', 'password']);
export type RemoteAuth = z.infer<typeof RemoteAuth>;

const remoteFields = {
  name: z.string().trim().min(1).max(60),
  host: HostName,
  port: z.number().int().min(1).max(65535).default(22),
  /** Ports de repli essayés si le port principal est filtré par le réseau (ex. 443, 2222). */
  altPorts: z.array(z.number().int().min(1).max(65535)).max(5).default([]),
  username: UserName,
  auth: RemoteAuth,
  /** Chemin LOCAL de la clé privée (auth `key`). `~` accepté. */
  keyPath: z.string().trim().max(1024).optional(),
};

/** Serveur enregistré tel que vu par l'interface : jamais de secret, seulement s'il y en a un. */
export const RemoteHostInfo = z.object({
  id: z.string().min(1).max(200),
  ...remoteFields,
  port: z.number().int(),
  /** Empreinte de clé d'hôte approuvée (`SHA256:…`), absente avant la première connexion. */
  fingerprint: z.string().optional(),
  /** Mot de passe ou phrase de passe enregistré (chiffré via safeStorage). */
  hasSecret: z.boolean(),
});
export type RemoteHostInfo = z.infer<typeof RemoteHostInfo>;

/** Ajout : `secret` = mot de passe (auth `password`) ou phrase de passe de la clé (auth `key`, facultative). */
export const RemoteHostInput = z
  .object({ ...remoteFields, secret: z.string().max(4096).optional() })
  .strict()
  .refine((r) => r.auth !== 'key' || !!r.keyPath, {
    message: 'chemin de clé requis',
    path: ['keyPath'],
  });
export type RemoteHostInput = z.input<typeof RemoteHostInput>;
/** Forme complète (port renseigné) telle qu'envoyée par l'interface. */
export type RemoteHostForm = z.output<typeof RemoteHostInput>;

/** Modification : `secret: null` efface le secret enregistré ; absent = inchangé. */
export const RemoteHostPatch = z
  .object({
    name: remoteFields.name,
    host: remoteFields.host,
    port: z.number().int().min(1).max(65535),
    altPorts: remoteFields.altPorts,
    username: remoteFields.username,
    auth: remoteFields.auth,
    keyPath: remoteFields.keyPath,
    secret: z.string().max(4096).nullable(),
  })
  .partial()
  .strict();
export type RemoteHostPatch = z.infer<typeof RemoteHostPatch>;

/** Étapes d'une connexion, affichées pendant l'attente. */
export const RemoteState = z.enum([
  'disconnected',
  'connecting',
  'installing',
  'starting',
  'connected',
  'error',
]);
export type RemoteState = z.infer<typeof RemoteState>;

export const RemoteStatus = z.object({
  id: z.string().min(1).max(200),
  state: RemoteState,
  /** Détail lisible (étape en cours ou erreur). */
  message: z.string().max(2000).optional(),
});
export type RemoteStatus = z.infer<typeof RemoteStatus>;

/** Réponse de `remote.connect` : adresse du tunnel local + jeton du cœur distant. */
export const RemoteConnectResult = z.object({
  connection: CoreConnection,
  /** Version du cœur distant (identique à celle de l'app). */
  version: z.string(),
});

/**
 * Détails d'erreur `host_key_unknown` / `host_key_changed` : empreinte présentée par le serveur, à confirmer par
 * l'utilisateur (`remote.connect` avec `trustFingerprint`). Une empreinte changée n'est jamais acceptée en silence.
 */
export const HostKeyDetails = z.object({
  fingerprint: z.string(),
  expected: z.string().optional(),
});
export type HostKeyDetails = z.infer<typeof HostKeyDetails>;

/** Dossiers d'un répertoire de la machine du cœur (choix d'un projet sur un serveur distant). */
export const DirListing = z.object({
  path: z.string(),
  parent: z.string().nullable(),
  home: z.string(),
  dirs: z.array(z.string()),
});
export type DirListing = z.infer<typeof DirListing>;

/** Nom du paquet serveur publié avec chaque release (Linux x64). */
export const serverPackageName = (version: string) => `lumio-server-linux-x64-${version}.tar.gz`;
