CREATE TABLE `discord_bindings` (
	`channel_id` text PRIMARY KEY NOT NULL,
	`guild_id` text,
	`draft_id` text NOT NULL,
	`message_id` text,
	`created_by` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
