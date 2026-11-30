CREATE TABLE `chat_projects` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	`starred` integer DEFAULT false NOT NULL,
	`archived_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `chat_project_docs` (
	`id` text PRIMARY KEY NOT NULL,
	`chat_project_id` text NOT NULL,
	`name` text NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`chat_project_id`) REFERENCES `chat_projects`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `chat_project_docs_project_idx` ON `chat_project_docs` (`chat_project_id`);
--> statement-breakpoint
ALTER TABLE `sessions` ADD `chat_project_id` text REFERENCES chat_projects(id) ON DELETE set null;
