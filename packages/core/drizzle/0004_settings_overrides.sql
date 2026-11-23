CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
ALTER TABLE `projects` ADD `use_claude_settings_override` integer;--> statement-breakpoint
ALTER TABLE `projects` ADD `include_connectors_override` integer;--> statement-breakpoint
UPDATE `projects` SET `use_claude_settings_override` = 1 WHERE `use_claude_settings` = 1;