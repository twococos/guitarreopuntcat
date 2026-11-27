CREATE TABLE `song_proposals` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer,
	`source` text DEFAULT 'user' NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`title` text NOT NULL,
	`artist` text NOT NULL,
	`album` text,
	`year` integer,
	`language` text,
	`duration_s` real,
	`spotify_id` text,
	`spotify_url` text,
	`image_url` text,
	`youtube_url` text,
	`match` text,
	`error` text,
	`notes` text,
	`reviewer_id` integer,
	`reviewed_at` text,
	`job_id` integer,
	`created_at` text DEFAULT (datetime('now')),
	FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`reviewer_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`job_id`) REFERENCES `transcription_jobs`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `song_proposals_status_idx` ON `song_proposals` (`status`,`id`);--> statement-breakpoint
CREATE INDEX `song_proposals_user_idx` ON `song_proposals` (`user_id`,`status`);