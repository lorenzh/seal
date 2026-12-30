CREATE TABLE `cameras` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`url` text NOT NULL,
	`cut_percent` integer DEFAULT 30 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `cameras_id_unique` ON `cameras` (`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `cameras_name_unique` ON `cameras` (`name`);--> statement-breakpoint
ALTER TABLE `inspections` ADD `cameras` text;--> statement-breakpoint
ALTER TABLE `printers` ADD `cameras` text DEFAULT '["printer"]' NOT NULL;