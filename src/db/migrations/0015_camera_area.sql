ALTER TABLE `cameras` ADD `area` text DEFAULT '{"x":0,"y":30,"width":100,"height":70}' NOT NULL;--> statement-breakpoint
UPDATE `cameras` SET `area` = json_object('x', 0, 'y', `cut_percent`, 'width', 100, 'height', 100 - `cut_percent`);--> statement-breakpoint
ALTER TABLE `cameras` DROP COLUMN `cut_percent`;--> statement-breakpoint
ALTER TABLE `printers` ADD `area` text DEFAULT '{"x":0,"y":30,"width":100,"height":70}' NOT NULL;--> statement-breakpoint
UPDATE `printers` SET `area` = (
	SELECT json_object('x', 0, 'y', json_extract(`value`, '$.cutPercent'), 'width', 100, 'height', 100 - json_extract(`value`, '$.cutPercent'))
	FROM `settings` WHERE `name` = 'monitoring'
) WHERE EXISTS (SELECT 1 FROM `settings` WHERE `name` = 'monitoring' AND json_extract(`value`, '$.cutPercent') IS NOT NULL);--> statement-breakpoint
UPDATE `settings` SET `value` = json_remove(`value`, '$.cutPercent') WHERE `name` = 'monitoring';--> statement-breakpoint
ALTER TABLE `cameras` ADD `area_live` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `printers` ADD `area_live` integer DEFAULT false NOT NULL;
