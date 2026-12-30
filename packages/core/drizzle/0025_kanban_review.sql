ALTER TABLE `projects` ADD `review_provider` text;
--> statement-breakpoint
ALTER TABLE `projects` ADD `review_model` text;
--> statement-breakpoint
ALTER TABLE `kanban_tasks` ADD `review_status` text DEFAULT 'none' NOT NULL;
--> statement-breakpoint
ALTER TABLE `kanban_tasks` ADD `review_output` text;
--> statement-breakpoint
ALTER TABLE `kanban_tasks` ADD `review_count` integer DEFAULT 0 NOT NULL;
