CREATE TABLE `guarded_prints` (
	`printer` text PRIMARY KEY NOT NULL,
	`file` text NOT NULL,
	`paused_at` text,
	`paused_by` text,
	`reason` text
);
--> statement-breakpoint
CREATE TABLE `inspections` (
	`id` text PRIMARY KEY NOT NULL,
	`at` text NOT NULL,
	`printer` text NOT NULL,
	`file` text NOT NULL,
	`layer` integer NOT NULL,
	`photos` integer NOT NULL,
	`model` text,
	`answers` text,
	`tokens` integer,
	`milliseconds` integer,
	`raw` text,
	`problem` text,
	`reported` integer NOT NULL,
	`right` integer
);
--> statement-breakpoint
CREATE TABLE `settings` (
	`name` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
