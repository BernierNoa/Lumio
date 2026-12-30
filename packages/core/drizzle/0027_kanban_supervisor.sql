ALTER TABLE `kanban_tasks` ADD `complexity` text;
--> statement-breakpoint
ALTER TABLE `kanban_tasks` ADD `brief` text;
--> statement-breakpoint
ALTER TABLE `kanban_tasks` ADD `lumy_note` text;
--> statement-breakpoint
ALTER TABLE `kanban_tasks` ADD `held` integer DEFAULT false NOT NULL;
