ALTER TABLE `projects` ADD `verify_command` text;
--> statement-breakpoint
ALTER TABLE `projects` ADD `max_concurrent_tasks` integer DEFAULT 2 NOT NULL;
--> statement-breakpoint
ALTER TABLE `projects` ADD `queue_active` integer DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE `projects` ADD `kanban_webhook_digest` text;
--> statement-breakpoint
CREATE TABLE `kanban_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text NOT NULL REFERENCES `projects`(`id`) ON DELETE cascade,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`column` text DEFAULT 'todo' NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`provider` text,
	`model` text,
	`effort` text,
	`session_id` text REFERENCES `sessions`(`id`) ON DELETE set null,
	`worktree_branch` text,
	`pr_url` text,
	`verify_status` text DEFAULT 'none' NOT NULL,
	`verify_output` text,
	`retry_count` integer DEFAULT 0 NOT NULL,
	`max_retries` integer DEFAULT 2 NOT NULL,
	`source` text DEFAULT 'manual' NOT NULL,
	`external_ref` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `kanban_tasks_project_col_idx` ON `kanban_tasks` (`project_id`, `column`, `position`);
--> statement-breakpoint
CREATE INDEX `kanban_tasks_session_idx` ON `kanban_tasks` (`session_id`);
