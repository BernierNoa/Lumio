ALTER TABLE `agents` ADD `project_id` text REFERENCES projects(id) ON DELETE set null;
