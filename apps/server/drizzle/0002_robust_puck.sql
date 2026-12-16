CREATE TABLE `puzzle_reviews` (
	`puzzle_id` text PRIMARY KEY NOT NULL,
	`interval_days` integer NOT NULL,
	`due_at` integer NOT NULL,
	`streak` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `puzzle_reviews_due` ON `puzzle_reviews` (`due_at`);--> statement-breakpoint
ALTER TABLE `puzzle_attempts` ADD `kind` text DEFAULT 'new' NOT NULL;--> statement-breakpoint
ALTER TABLE `puzzle_attempts` ADD `puzzle_rating` integer;--> statement-breakpoint
ALTER TABLE `puzzle_attempts` ADD `user_rating` real;--> statement-breakpoint
ALTER TABLE `puzzle_attempts` ADD `user_rd` real;--> statement-breakpoint
ALTER TABLE `puzzle_attempts` ADD `user_volatility` real;