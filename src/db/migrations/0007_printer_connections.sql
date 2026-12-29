ALTER TABLE `printers` ADD `connection` text DEFAULT 'creality' NOT NULL;--> statement-breakpoint
ALTER TABLE `printers` ADD `secret` text;--> statement-breakpoint
ALTER TABLE `printers` ADD `serial` text;