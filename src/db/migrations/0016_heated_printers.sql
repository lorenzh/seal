CREATE TABLE `heated_printers` (
	`printer` text NOT NULL,
	`heater` text NOT NULL,
	`target` integer NOT NULL,
	`off_at` text NOT NULL,
	PRIMARY KEY(`printer`, `heater`)
);
