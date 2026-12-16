CREATE TABLE `accounts` (
	`platform` text PRIMARY KEY NOT NULL,
	`username` text NOT NULL,
	`profile_url` text NOT NULL,
	`current_ratings` text NOT NULL,
	`raw_profile` text,
	`last_synced_at` integer
);
--> statement-breakpoint
CREATE TABLE `games` (
	`id` text PRIMARY KEY NOT NULL,
	`platform` text NOT NULL,
	`played_at` integer NOT NULL,
	`time_class` text NOT NULL,
	`rated` integer NOT NULL,
	`color` text NOT NULL,
	`result` text NOT NULL,
	`my_rating` integer,
	`opponent` text NOT NULL,
	`opponent_rating` integer,
	`eco` text,
	`opening_name` text,
	`pgn` text,
	`url` text
);
--> statement-breakpoint
CREATE INDEX `games_platform_played_at` ON `games` (`platform`,`played_at`);--> statement-breakpoint
CREATE TABLE `rating_snapshots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`platform` text NOT NULL,
	`time_class` text NOT NULL,
	`rating` integer NOT NULL,
	`rd` integer,
	`recorded_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rating_snapshots_unique` ON `rating_snapshots` (`platform`,`time_class`,`recorded_at`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`platform` text NOT NULL,
	`kind` text NOT NULL,
	`cursor` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`platform`, `kind`)
);
