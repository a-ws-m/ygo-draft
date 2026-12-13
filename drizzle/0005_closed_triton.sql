ALTER TABLE `user` ADD `handle` text;--> statement-breakpoint
ALTER TABLE `user` ADD `pfp_card_id` integer;--> statement-breakpoint
ALTER TABLE `user` ADD `pfp_crop` text;--> statement-breakpoint
CREATE UNIQUE INDEX `user_handle_unique` ON `user` (`handle`);