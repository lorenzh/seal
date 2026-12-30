ALTER TABLE `inspections` ADD `trouble` text;--> statement-breakpoint
-- Until now the owner said whether the answer was right. It was, when it named a problem and there was one, or neither.
UPDATE `inspections` SET `trouble` = CASE WHEN `right` = (
  coalesce(json_extract(`answers`, '$.loose'), 0) >= 0.7
  OR coalesce(json_extract(`answers`, '$.tangle'), 0) >= 0.7
  OR coalesce(json_extract(`answers`, '$.strand'), 0) >= 0.7
  OR coalesce(json_extract(`answers`, '$.blob'), 0) >= 0.7
) THEN 'yes' ELSE 'no' END WHERE `right` IS NOT NULL AND `answers` IS NOT NULL;
