ALTER TABLE `akw_installation` ADD `activationTokenHash` varchar(64);--> statement-breakpoint
ALTER TABLE `akw_installation` ADD `activationExpiresAt` timestamp;--> statement-breakpoint
ALTER TABLE `akw_installation` ADD `activationUsedAt` timestamp;