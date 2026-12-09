-- Mémoire persistante : faits durables courts, globaux ou propres à un projet (code ou Chat).
CREATE TABLE `memories` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`scope_id` text NOT NULL DEFAULT '',
	`content` text NOT NULL,
	`norm` text NOT NULL,
	`pinned` integer NOT NULL DEFAULT 0,
	`uses` integer NOT NULL DEFAULT 0,
	`source_session` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `memories_norm_idx` ON `memories` (`scope`, `scope_id`, `norm`);
--> statement-breakpoint
CREATE VIRTUAL TABLE `memory_fts` USING fts5(`content`, content = 'memories', content_rowid = 'rowid', tokenize = 'unicode61 remove_diacritics 2');
--> statement-breakpoint
CREATE TRIGGER `memories_ai` AFTER INSERT ON `memories` BEGIN
  INSERT INTO `memory_fts` (`rowid`, `content`) VALUES (new.`rowid`, new.`content`);
END;
--> statement-breakpoint
CREATE TRIGGER `memories_ad` AFTER DELETE ON `memories` BEGIN
  INSERT INTO `memory_fts` (`memory_fts`, `rowid`, `content`) VALUES ('delete', old.`rowid`, old.`content`);
END;
--> statement-breakpoint
CREATE TRIGGER `memories_au` AFTER UPDATE OF `content` ON `memories` BEGIN
  INSERT INTO `memory_fts` (`memory_fts`, `rowid`, `content`) VALUES ('delete', old.`rowid`, old.`content`);
  INSERT INTO `memory_fts` (`rowid`, `content`) VALUES (new.`rowid`, new.`content`);
END;
