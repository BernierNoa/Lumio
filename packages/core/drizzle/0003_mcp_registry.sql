ALTER TABLE `mcp_servers` ADD `description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `header_keys` text;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `enabled` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `last_test_at` integer;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `last_test_ok` integer;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `last_test_ms` integer;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `last_test_tools` text;--> statement-breakpoint
ALTER TABLE `mcp_servers` ADD `last_test_error` text;--> statement-breakpoint
CREATE UNIQUE INDEX `mcp_servers_name_unique` ON `mcp_servers` (`name`);