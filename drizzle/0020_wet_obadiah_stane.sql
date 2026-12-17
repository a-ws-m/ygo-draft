ALTER TABLE `cubes` ADD `bundle_parent_index` integer;--> statement-breakpoint
ALTER TABLE `cubes` ADD `is_free` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `drafts` ADD `bundle_skip_turn` integer DEFAULT false NOT NULL;