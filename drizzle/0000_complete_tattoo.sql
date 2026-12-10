CREATE TABLE `cards` (
	`id` integer PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`type` text NOT NULL,
	`api_data` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `cubes` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`draft_id` text,
	`card_id` integer,
	`index` integer,
	`owner` text,
	`pile` integer,
	`picked` integer DEFAULT false,
	`custom_rarity` text,
	FOREIGN KEY (`draft_id`) REFERENCES `drafts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`card_id`) REFERENCES `cards`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `cubes_draft_id_idx` ON `cubes` (`draft_id`);--> statement-breakpoint
CREATE TABLE `drafts` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`created_by` text,
	`participants` text,
	`status` text DEFAULT 'waiting',
	`draft_method` text,
	`pool_size` integer,
	`number_of_players` integer,
	`connected_users` integer DEFAULT 0,
	`number_of_piles` integer,
	`pack_size` integer,
	`drafted_deck_size` integer,
	`picks_per_pack` integer DEFAULT 1,
	`current_player` integer DEFAULT 0
);
