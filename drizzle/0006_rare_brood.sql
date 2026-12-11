CREATE TABLE `cube_launches` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`cube_id` text NOT NULL,
	`user_id` text,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`cube_id`) REFERENCES `public_cubes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `cube_launches_cube_idx` ON `cube_launches` (`cube_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `cube_upvotes` (
	`cube_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	PRIMARY KEY(`cube_id`, `user_id`),
	FOREIGN KEY (`cube_id`) REFERENCES `public_cubes`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `cube_upvotes_cube_idx` ON `cube_upvotes` (`cube_id`,`created_at`);--> statement-breakpoint
CREATE TABLE `public_cubes` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`author_id` text,
	`author_name` text,
	`author_handle` text,
	`visibility` text DEFAULT 'unlisted' NOT NULL,
	`status` text DEFAULT 'published' NOT NULL,
	`card_count` integer,
	`cards` text NOT NULL,
	`is_featured` integer DEFAULT false NOT NULL,
	`created_at` integer DEFAULT (unixepoch()) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch()) NOT NULL,
	FOREIGN KEY (`author_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `public_cubes_author_idx` ON `public_cubes` (`author_id`,`created_at`);--> statement-breakpoint
ALTER TABLE `drafts` ADD `source_cube_id` text REFERENCES public_cubes(id);