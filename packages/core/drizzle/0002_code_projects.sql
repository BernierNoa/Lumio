ALTER TABLE `projects` ADD `use_claude_settings` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sessions` ADD `archived_at` integer;