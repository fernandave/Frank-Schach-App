CREATE TABLE `puzzle_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`puzzle_id` text NOT NULL,
	`solved` integer NOT NULL,
	`time_ms` integer NOT NULL,
	`attempted_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `puzzle_attempts_puzzle` ON `puzzle_attempts` (`puzzle_id`);--> statement-breakpoint
CREATE INDEX `puzzle_attempts_at` ON `puzzle_attempts` (`attempted_at`);--> statement-breakpoint
CREATE TABLE `puzzles` (
	`id` text PRIMARY KEY NOT NULL,
	`fen` text NOT NULL,
	`moves` text NOT NULL,
	`rating` integer NOT NULL,
	`rating_deviation` integer NOT NULL,
	`popularity` integer NOT NULL,
	`nb_plays` integer NOT NULL,
	`themes` text NOT NULL,
	`game_url` text,
	`opening_tags` text
);
--> statement-breakpoint
CREATE INDEX `puzzles_rating` ON `puzzles` (`rating`);