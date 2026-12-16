CREATE TABLE `akw_accounts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`name` varchar(200) NOT NULL,
	`email` varchar(320) NOT NULL,
	`role` enum('principal','operations','finance','lecture') NOT NULL DEFAULT 'lecture',
	`active` boolean NOT NULL DEFAULT true,
	`mustChangePassword` boolean NOT NULL DEFAULT false,
	`passwordHash` varchar(255) NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `akw_accounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `akw_accounts_email_unique` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `akw_login_attempts` (
	`id` int AUTO_INCREMENT NOT NULL,
	`emailHash` varchar(64) NOT NULL,
	`ipHash` varchar(64) NOT NULL,
	`failureCount` int NOT NULL DEFAULT 0,
	`lockedUntil` timestamp,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `akw_login_attempts_id` PRIMARY KEY(`id`),
	CONSTRAINT `akw_login_attempts_key_unique` UNIQUE(`emailHash`,`ipHash`)
);
--> statement-breakpoint
CREATE TABLE `akw_sessions` (
	`id` int AUTO_INCREMENT NOT NULL,
	`accountId` int NOT NULL,
	`tokenHash` varchar(64) NOT NULL,
	`csrfTokenHash` varchar(64) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`lastSeenAt` timestamp NOT NULL DEFAULT (now()),
	`expiresAt` timestamp NOT NULL,
	`revokedAt` timestamp,
	CONSTRAINT `akw_sessions_id` PRIMARY KEY(`id`),
	CONSTRAINT `akw_sessions_token_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `akw_audit` (
	`id` int AUTO_INCREMENT NOT NULL,
	`actorId` int NOT NULL,
	`actorName` varchar(150) NOT NULL,
	`action` varchar(64) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`reference` varchar(100) NOT NULL,
	`recordId` varchar(36) NOT NULL,
	`affairId` varchar(36),
	`beforeData` json,
	`afterData` json,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `akw_audit_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `akw_records` (
	`id` varchar(36) NOT NULL,
	`kind` varchar(32) NOT NULL,
	`affairId` varchar(36),
	`reference` varchar(100) NOT NULL,
	`data` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`archived` boolean NOT NULL DEFAULT false,
	`createdBy` int NOT NULL,
	`updatedBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `akw_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `akw_kind_reference` UNIQUE(`kind`,`reference`)
);
--> statement-breakpoint
CREATE INDEX `akw_accounts_role_idx` ON `akw_accounts` (`role`);--> statement-breakpoint
CREATE INDEX `akw_login_attempts_locked_idx` ON `akw_login_attempts` (`lockedUntil`);--> statement-breakpoint
CREATE INDEX `akw_sessions_account_idx` ON `akw_sessions` (`accountId`);--> statement-breakpoint
CREATE INDEX `akw_sessions_expiration_idx` ON `akw_sessions` (`expiresAt`);--> statement-breakpoint
CREATE INDEX `akw_audit_affair` ON `akw_audit` (`affairId`);--> statement-breakpoint
CREATE INDEX `akw_affair_idx` ON `akw_records` (`affairId`);--> statement-breakpoint
CREATE INDEX `akw_kind_idx` ON `akw_records` (`kind`);