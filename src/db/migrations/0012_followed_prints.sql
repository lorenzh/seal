CREATE TABLE `followed_prints` (
	`printer` text PRIMARY KEY NOT NULL,
	`file` text NOT NULL,
	`since` text NOT NULL,
	`told` text NOT NULL
);
