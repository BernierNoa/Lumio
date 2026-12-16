ALTER TABLE `sessions` ADD `orchestrator_enabled` integer;
--> statement-breakpoint
CREATE TABLE `orchestrator_states` (
	`session_id` text PRIMARY KEY NOT NULL REFERENCES `sessions`(`id`) ON DELETE cascade,
	`tasks_json` text DEFAULT '[]' NOT NULL,
	`runs_json` text DEFAULT '[]' NOT NULL,
	`updated_at` integer NOT NULL
);
