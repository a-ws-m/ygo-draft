CREATE TABLE `card_misses` (
	`id` integer PRIMARY KEY NOT NULL,
	`fetched_at` integer DEFAULT (unixepoch()) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `drafts_created_by_idx` ON `drafts` (`created_by`,`created_at`);