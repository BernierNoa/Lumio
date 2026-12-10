ALTER TABLE `workflows` ADD `webhook_secret_hash` text;
--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `state_json` text;
--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `waiting_until` integer;
