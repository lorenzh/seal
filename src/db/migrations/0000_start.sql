CREATE TABLE `calibrations` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`filament` text NOT NULL,
	`test` text NOT NULL,
	`printer` text NOT NULL,
	`process` text NOT NULL,
	`job_id` text NOT NULL,
	`before` real NOT NULL,
	`scale` text NOT NULL,
	`how_to_read` text NOT NULL,
	`photos` text NOT NULL,
	`suggestion` text,
	`result` text
);
--> statement-breakpoint
CREATE INDEX `calibrations_filament` ON `calibrations` (`filament`);--> statement-breakpoint
CREATE TABLE `jobs` (
	`id` text PRIMARY KEY NOT NULL,
	`status` text NOT NULL,
	`created_at` text NOT NULL,
	`model_name` text NOT NULL,
	`request` text NOT NULL,
	`profile_commit` text NOT NULL,
	`setup` text,
	`finished_at` text,
	`result` text,
	`error` text
);
--> statement-breakpoint
CREATE TABLE `spool_prints` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`spool_id` text NOT NULL,
	`job_id` text NOT NULL,
	`grams` real NOT NULL,
	`started_at` text NOT NULL,
	FOREIGN KEY (`spool_id`) REFERENCES `spools`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `spool_prints_spool` ON `spool_prints` (`spool_id`);--> statement-breakpoint
CREATE TABLE `spools` (
	`position` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`id` text NOT NULL,
	`name` text NOT NULL,
	`filament_profile` text NOT NULL,
	`remaining_grams` real NOT NULL,
	`color` text,
	`note` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `spools_id_unique` ON `spools` (`id`);