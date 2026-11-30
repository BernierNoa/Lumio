-- Recherche globale : index plein texte des messages (utilisateur et réponses complètes), tenu à jour par triggers.
CREATE VIRTUAL TABLE `search_fts` USING fts5(`text`, `session_id` UNINDEXED, `seq` UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');
--> statement-breakpoint
CREATE TRIGGER `events_search_ai` AFTER INSERT ON `events`
WHEN new.`type` IN ('message.user', 'message.completed') BEGIN
  INSERT INTO `search_fts` (`rowid`, `text`, `session_id`, `seq`)
  VALUES (new.`id`, coalesce(json_extract(new.`payload`, '$.text'), ''), new.`session_id`, new.`seq`);
END;
--> statement-breakpoint
CREATE TRIGGER `events_search_ad` AFTER DELETE ON `events`
WHEN old.`type` IN ('message.user', 'message.completed') BEGIN
  DELETE FROM `search_fts` WHERE `rowid` = old.`id`;
END;
--> statement-breakpoint
INSERT INTO `search_fts` (`rowid`, `text`, `session_id`, `seq`)
SELECT `id`, coalesce(json_extract(`payload`, '$.text'), ''), `session_id`, `seq` FROM `events`
WHERE `type` IN ('message.user', 'message.completed');
--> statement-breakpoint
CREATE INDEX `events_type_created_idx` ON `events` (`type`, `created_at`);
