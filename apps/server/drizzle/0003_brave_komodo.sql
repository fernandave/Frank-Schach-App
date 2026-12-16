CREATE TABLE `game_analyses` (
	`game_id` text PRIMARY KEY NOT NULL,
	`analyzed_at` integer NOT NULL,
	`engine` text NOT NULL,
	`nodes` integer NOT NULL,
	`accuracy` real,
	`opponent_accuracy` real,
	`inaccuracies` integer NOT NULL,
	`mistakes` integer NOT NULL,
	`blunders` integer NOT NULL,
	`start_win` real NOT NULL,
	`moves` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `mistake_tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`game_id` text NOT NULL,
	`ply` integer NOT NULL,
	`fen` text NOT NULL,
	`moves` text NOT NULL,
	`severity` text NOT NULL,
	`phase` text NOT NULL,
	`played_san` text NOT NULL,
	`best_san` text NOT NULL,
	`win_best` real NOT NULL,
	`win_played` real NOT NULL,
	`created_at` integer NOT NULL,
	`interval_days` integer,
	`due_at` integer,
	`attempts` integer DEFAULT 0 NOT NULL,
	`solved` integer DEFAULT 0 NOT NULL,
	`last_attempt_at` integer,
	`learned` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE INDEX `mistake_tasks_game` ON `mistake_tasks` (`game_id`);--> statement-breakpoint
CREATE INDEX `mistake_tasks_due` ON `mistake_tasks` (`due_at`);