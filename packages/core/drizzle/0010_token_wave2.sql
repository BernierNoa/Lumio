ALTER TABLE `sessions` ADD `tools_enabled` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `browser_enabled` integer;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `compacted_summary` text;
--> statement-breakpoint
ALTER TABLE `agents` ADD `fresh_session_on_cron` integer DEFAULT false NOT NULL;
