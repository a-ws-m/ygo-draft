-- Resolve duplicate `name`s before the partial UNIQUE index can exist. The index
-- excludes `status = 'removed'` rows (a soft-deleted cube frees its name, and
-- there is no restore UI to reclaim it). So `removed` rows are neither compared
-- nor rewritten: the winner is the lowest-`rowid` **non-removed** row per name,
-- and only the non-removed losers are suffixed with their unique `id`.
-- Deterministic (fixed winner, stable suffix) and idempotent (a second run finds
-- no duplicate left among non-removed rows, so the WHERE matches nothing).
UPDATE `public_cubes` SET `name` = `name` || '-' || `id` WHERE `status` <> 'removed' AND `rowid` NOT IN (SELECT MIN(`rowid`) FROM `public_cubes` WHERE `status` <> 'removed' GROUP BY `name`);--> statement-breakpoint
CREATE UNIQUE INDEX `public_cubes_name_unique` ON `public_cubes` (`name`) WHERE "public_cubes"."status" <> 'removed';
