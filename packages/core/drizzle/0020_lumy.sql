CREATE TABLE `lumy_profiles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT 'Lumy' NOT NULL,
	`handle` text DEFAULT '@lumy' NOT NULL,
	`orb_style` text DEFAULT 'orb' NOT NULL,
	`tagline` text DEFAULT '' NOT NULL,
	`personality` text DEFAULT '' NOT NULL,
	`instructions` text DEFAULT '' NOT NULL,
	`rules_json` text DEFAULT '[]' NOT NULL,
	`autonomy` text DEFAULT 'balanced' NOT NULL,
	`provider` text DEFAULT 'claude' NOT NULL,
	`model` text,
	`effort` text,
	`project_id` text REFERENCES `projects`(`id`) ON DELETE set null,
	`memory_mode` text DEFAULT 'read_write' NOT NULL,
	`mcp_enabled` integer DEFAULT true NOT NULL,
	`heartbeat_enabled` integer DEFAULT false NOT NULL,
	`heartbeat_cron` text DEFAULT '0 8 * * *' NOT NULL,
	`main_session_id` text REFERENCES `sessions`(`id`) ON DELETE set null,
	`last_heartbeat_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lumy_routines` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`prompt` text NOT NULL,
	`schedule` text NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`fresh_session` integer DEFAULT true NOT NULL,
	`require_approval` integer DEFAULT false NOT NULL,
	`session_id` text REFERENCES `sessions`(`id`) ON DELETE set null,
	`last_run_at` integer,
	`last_status` text DEFAULT 'idle' NOT NULL,
	`last_error` text,
	`run_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `lumy_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`prompt` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`priority` text DEFAULT 'medium' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`status_note` text DEFAULT '' NOT NULL,
	`result` text DEFAULT '' NOT NULL,
	`source` text DEFAULT 'user' NOT NULL,
	`routine_id` text REFERENCES `lumy_routines`(`id`) ON DELETE set null,
	`session_id` text REFERENCES `sessions`(`id`) ON DELETE set null,
	`created_at` integer NOT NULL,
	`started_at` integer,
	`completed_at` integer,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `lumy_tasks_status_idx` ON `lumy_tasks` (`status`,`updated_at`);
--> statement-breakpoint
CREATE INDEX `lumy_tasks_session_idx` ON `lumy_tasks` (`session_id`);
--> statement-breakpoint
CREATE TABLE `lumy_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`action` text NOT NULL,
	`reason` text DEFAULT '' NOT NULL,
	`risk_level` text DEFAULT 'medium' NOT NULL,
	`payload` text DEFAULT '' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`task_id` text REFERENCES `lumy_tasks`(`id`) ON DELETE set null,
	`routine_id` text REFERENCES `lumy_routines`(`id`) ON DELETE set null,
	`session_id` text REFERENCES `sessions`(`id`) ON DELETE set null,
	`decision_note` text DEFAULT '' NOT NULL,
	`decided_at` integer,
	`created_at` integer NOT NULL,
	`expires_at` integer
);
--> statement-breakpoint
CREATE INDEX `lumy_approvals_status_idx` ON `lumy_approvals` (`status`,`created_at`);
--> statement-breakpoint
CREATE TABLE `lumy_inbox` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`body` text DEFAULT '' NOT NULL,
	`unread` integer DEFAULT true NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`archived` integer DEFAULT false NOT NULL,
	`task_id` text REFERENCES `lumy_tasks`(`id`) ON DELETE set null,
	`routine_id` text REFERENCES `lumy_routines`(`id`) ON DELETE set null,
	`approval_id` text REFERENCES `lumy_approvals`(`id`) ON DELETE set null,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `lumy_inbox_created_idx` ON `lumy_inbox` (`archived`,`created_at`);
--> statement-breakpoint
CREATE TABLE `lumy_spaces` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`title` text NOT NULL,
	`icon` text DEFAULT 'sparkles' NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`content` text DEFAULT '' NOT NULL,
	`items_json` text DEFAULT '[]' NOT NULL,
	`pinned` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `lumy_spaces_slug_idx` ON `lumy_spaces` (`slug`);
