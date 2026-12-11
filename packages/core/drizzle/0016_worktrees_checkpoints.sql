ALTER TABLE `sessions` ADD `worktree_path` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `worktree_branch` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `worktree_base_branch` text;
--> statement-breakpoint
ALTER TABLE `sessions` ADD `worktree_merged_at` integer;
--> statement-breakpoint
CREATE TABLE `checkpoints` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text NOT NULL REFERENCES `sessions`(`id`) ON DELETE cascade,
	`project_id` text REFERENCES `projects`(`id`) ON DELETE set null,
	`event_seq` integer NOT NULL,
	`git_ref` text NOT NULL,
	`label` text DEFAULT '' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `checkpoints_session_idx` ON `checkpoints` (`session_id`, `event_seq`);
