CREATE TABLE `artifacts` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text REFERENCES `sessions`(`id`) ON DELETE set null,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`content` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL,
	`share_token` text,
	`shared_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `artifacts_session_idx` ON `artifacts` (`session_id`);
--> statement-breakpoint
CREATE UNIQUE INDEX `artifacts_share_token_idx` ON `artifacts` (`share_token`);
