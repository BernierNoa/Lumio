CREATE TABLE `agents` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`role` text DEFAULT '' NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	`mission` text DEFAULT '' NOT NULL,
	`context` text DEFAULT '' NOT NULL,
	`provider` text DEFAULT 'claude' NOT NULL,
	`model` text,
	`effort` text,
	`mcp` integer DEFAULT true NOT NULL,
	`talk` integer DEFAULT true NOT NULL,
	`schedule` text,
	`schedule_enabled` integer DEFAULT false NOT NULL,
	`session_id` text REFERENCES sessions(id) ON DELETE set null,
	`last_run_at` integer,
	`last_run_trigger` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `agents_name_idx` ON `agents` (`name`);
