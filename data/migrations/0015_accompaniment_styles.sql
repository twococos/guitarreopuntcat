CREATE TABLE `accompaniment_styles` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`def` text NOT NULL,
	`created_at` text DEFAULT (datetime('now')),
	`updated_at` text DEFAULT (datetime('now')),
	`updated_by` integer,
	FOREIGN KEY (`updated_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
