/**
 * Stockage de secrets injectable. L'implémentation `safeStorage` (chiffrement par l'OS) viendra avec
 * Electron ; le core ne voit que cette interface. Les secrets ne sont jamais écrits en base ni loggés.
 */
export interface SecretStore {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  /** Noms des clés seulement. */
  keys(): Promise<string[]>;
}

/** Implémentation en mémoire (tests, CLI) : rien n'est persisté. */
export class MemorySecretStore implements SecretStore {
  private readonly map = new Map<string, string>();
  get(key: string) {
    return Promise.resolve(this.map.get(key));
  }
  set(key: string, value: string) {
    this.map.set(key, value);
    return Promise.resolve();
  }
  delete(key: string) {
    this.map.delete(key);
    return Promise.resolve();
  }
  keys() {
    return Promise.resolve([...this.map.keys()]);
  }
}
