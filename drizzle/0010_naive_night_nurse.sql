DROP INDEX `user_handle_unique`;--> statement-breakpoint
ALTER TABLE `user` DROP COLUMN `handle`;--> statement-breakpoint
ALTER TABLE `public_cubes` DROP COLUMN `author_handle`;