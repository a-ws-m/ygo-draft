CREATE TABLE `cube_favourites` (
	`cube_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY(`cube_id`, `user_id`),
	FOREIGN KEY (`cube_id`) REFERENCES `public_cubes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `cube_favourites_cube_idx` ON `cube_favourites` (`cube_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `public_cubes` ADD `cards_hash` text;--> statement-breakpoint
ALTER TABLE `public_cubes` ADD `card_id_min` integer;--> statement-breakpoint
ALTER TABLE `public_cubes` ADD `card_id_max` integer;--> statement-breakpoint
ALTER TABLE `public_cubes` ADD `tcg_date_min` text;--> statement-breakpoint
ALTER TABLE `public_cubes` ADD `tcg_date_max` text;--> statement-breakpoint
CREATE INDEX `public_cubes_cards_hash_idx` ON `public_cubes` (`cards_hash`);--> statement-breakpoint
CREATE INDEX `public_cubes_card_id_range_idx` ON `public_cubes` (`card_id_min`,`card_id_max`);--> statement-breakpoint
CREATE INDEX `public_cubes_tcg_date_range_idx` ON `public_cubes` (`tcg_date_min`,`tcg_date_max`);