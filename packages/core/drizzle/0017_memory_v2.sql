-- Mémoire v2 : typage, entités/tags, importance, temporalité, cycle de vie (soft-delete / supersede),
-- embeddings locaux en BLOB, graphe léger d'entités, résumés épisodiques de sessions,
-- surcharge mémoire par session et accès mémoire configurable par agent.

ALTER TABLE `memories` ADD COLUMN `category` text NOT NULL DEFAULT 'fact';
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `tags_json` text NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `entities_json` text NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `importance` integer NOT NULL DEFAULT 3;
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `confidence` real NOT NULL DEFAULT 1.0;
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `status` text NOT NULL DEFAULT 'active';
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `superseded_by` text;
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `source_type` text NOT NULL DEFAULT 'manual';
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `last_accessed_at` integer;
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `expires_at` integer;
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `archived_at` integer;
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `embedding` blob;
--> statement-breakpoint
ALTER TABLE `memories` ADD COLUMN `embedding_model` text;
--> statement-breakpoint
CREATE INDEX `memories_status_scope_idx` ON `memories` (`status`, `scope`, `scope_id`);
--> statement-breakpoint
DROP TRIGGER IF EXISTS `memories_ai`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `memories_ad`;
--> statement-breakpoint
DROP TRIGGER IF EXISTS `memories_au`;
--> statement-breakpoint
DROP TABLE IF EXISTS `memory_fts`;
--> statement-breakpoint
CREATE VIRTUAL TABLE `memory_fts` USING fts5(
  `content`,
  `tags_json`,
  `entities_json`,
  `category`,
  content = 'memories',
  content_rowid = 'rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint
INSERT INTO `memory_fts` (`rowid`, `content`, `tags_json`, `entities_json`, `category`)
SELECT `rowid`, `content`, `tags_json`, `entities_json`, `category` FROM `memories`;
--> statement-breakpoint
CREATE TRIGGER `memories_ai` AFTER INSERT ON `memories` BEGIN
  INSERT INTO `memory_fts` (`rowid`, `content`, `tags_json`, `entities_json`, `category`)
  VALUES (new.`rowid`, new.`content`, new.`tags_json`, new.`entities_json`, new.`category`);
END;
--> statement-breakpoint
CREATE TRIGGER `memories_ad` AFTER DELETE ON `memories` BEGIN
  INSERT INTO `memory_fts` (`memory_fts`, `rowid`, `content`, `tags_json`, `entities_json`, `category`)
  VALUES ('delete', old.`rowid`, old.`content`, old.`tags_json`, old.`entities_json`, old.`category`);
END;
--> statement-breakpoint
CREATE TRIGGER `memories_au` AFTER UPDATE OF `content`, `tags_json`, `entities_json`, `category` ON `memories` BEGIN
  INSERT INTO `memory_fts` (`memory_fts`, `rowid`, `content`, `tags_json`, `entities_json`, `category`)
  VALUES ('delete', old.`rowid`, old.`content`, old.`tags_json`, old.`entities_json`, old.`category`);
  INSERT INTO `memory_fts` (`rowid`, `content`, `tags_json`, `entities_json`, `category`)
  VALUES (new.`rowid`, new.`content`, new.`tags_json`, new.`entities_json`, new.`category`);
END;
--> statement-breakpoint
CREATE TABLE `memory_links` (
  `source_id` text NOT NULL REFERENCES `memories`(`id`) ON DELETE CASCADE,
  `target_id` text NOT NULL REFERENCES `memories`(`id`) ON DELETE CASCADE,
  `relation` text NOT NULL,
  `weight` real NOT NULL DEFAULT 1.0,
  `created_at` integer NOT NULL,
  PRIMARY KEY (`source_id`, `target_id`, `relation`)
);
--> statement-breakpoint
CREATE INDEX `memory_links_target_idx` ON `memory_links` (`target_id`);
--> statement-breakpoint
CREATE TABLE `memory_meta` (
  `key` text PRIMARY KEY NOT NULL,
  `value` text NOT NULL,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `session_summaries` (
  `session_id` text PRIMARY KEY NOT NULL REFERENCES `sessions`(`id`) ON DELETE CASCADE,
  `summary` text NOT NULL,
  `keywords` text NOT NULL DEFAULT '',
  `last_seq` integer NOT NULL DEFAULT 0,
  `updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE VIRTUAL TABLE `session_summaries_fts` USING fts5(
  `summary`,
  `keywords`,
  content = 'session_summaries',
  content_rowid = 'rowid',
  tokenize = 'unicode61 remove_diacritics 2'
);
--> statement-breakpoint
CREATE TRIGGER `session_summaries_ai` AFTER INSERT ON `session_summaries` BEGIN
  INSERT INTO `session_summaries_fts` (`rowid`, `summary`, `keywords`)
  VALUES (new.`rowid`, new.`summary`, new.`keywords`);
END;
--> statement-breakpoint
CREATE TRIGGER `session_summaries_ad` AFTER DELETE ON `session_summaries` BEGIN
  INSERT INTO `session_summaries_fts` (`session_summaries_fts`, `rowid`, `summary`, `keywords`)
  VALUES ('delete', old.`rowid`, old.`summary`, old.`keywords`);
END;
--> statement-breakpoint
CREATE TRIGGER `session_summaries_au` AFTER UPDATE OF `summary`, `keywords` ON `session_summaries` BEGIN
  INSERT INTO `session_summaries_fts` (`session_summaries_fts`, `rowid`, `summary`, `keywords`)
  VALUES ('delete', old.`rowid`, old.`summary`, old.`keywords`);
  INSERT INTO `session_summaries_fts` (`rowid`, `summary`, `keywords`)
  VALUES (new.`rowid`, new.`summary`, new.`keywords`);
END;
--> statement-breakpoint
ALTER TABLE `sessions` ADD COLUMN `memory_enabled` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD COLUMN `last_memory_seq` integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `agents` ADD COLUMN `memory_mode` text NOT NULL DEFAULT 'none';
