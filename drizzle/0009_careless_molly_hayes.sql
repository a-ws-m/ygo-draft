-- Resolve duplicate `name`s before the UNIQUE index can exist. Every anonymous
-- account previously defaulted to "Anonymous", so keep the earliest row per name
-- (lowest `rowid`) and suffix the rest with their own unique `id` — deterministic
-- (fixed winner, stable suffix) and idempotent (a second run finds no duplicates,
-- so the WHERE matches nothing).
UPDATE `user` SET `name` = `name` || '-' || `id` WHERE `rowid` NOT IN (SELECT MIN(`rowid`) FROM `user` GROUP BY `name`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_name_unique` ON `user` (`name`);
