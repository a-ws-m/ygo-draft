CREATE UNIQUE INDEX `cubes_draft_id_index_unique` ON `cubes` (`draft_id`,`index`);--> statement-breakpoint
ALTER TABLE `cubes` DROP COLUMN `pile`;--> statement-breakpoint
CREATE INDEX `drafts_created_at_idx` ON `drafts` (`created_at`);--> statement-breakpoint
ALTER TABLE `drafts` DROP COLUMN `connected_users`;--> statement-breakpoint
ALTER TABLE `drafts` DROP COLUMN `current_player`;