/** @lumio/core — ne dépend d'aucun module Electron (PLAN §2, vérifié par tools/arch-check). */
export type { AdapterSession, AdapterSink, AdapterStartOptions, AgentAdapter } from './adapter';
export { ClaudeAdapter, type ClaudeAdapterOptions } from './adapters/claude';
export { SdkEventMapper } from './adapters/claude-mapper';
export { FakeAdapter, loadFixture, type FakeAdapterOptions } from './adapters/fake';
export { createLogger, redact, silentLogger, type Logger } from './logger';
export { MemorySecretStore, type SecretStore } from './secrets';
export { ProjectService } from './project-service';
export * from './projects';
export { sanitizeSuggestions } from './adapters/permissions';
export { SessionManager, type CreateSessionParams } from './session-manager';
export { startCore, type CoreHandle, type CoreOptions } from './server';
export { openStorage, type Storage } from './storage/db';
export { Repo } from './storage/repo';
