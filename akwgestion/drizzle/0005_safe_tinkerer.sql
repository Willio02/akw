CREATE TABLE `akw_clients` (
	`id` varchar(36) NOT NULL,
	`reference` varchar(100) NOT NULL,
	`data` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`archived` boolean NOT NULL DEFAULT false,
	`createdBy` int NOT NULL,
	`updatedBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `akw_clients_id` PRIMARY KEY(`id`),
	CONSTRAINT `akw_clients_reference_unique` UNIQUE(`reference`)
);
--> statement-breakpoint
CREATE TABLE `akw_suppliers` (
	`id` varchar(36) NOT NULL,
	`reference` varchar(100) NOT NULL,
	`data` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`archived` boolean NOT NULL DEFAULT false,
	`createdBy` int NOT NULL,
	`updatedBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `akw_suppliers_id` PRIMARY KEY(`id`),
	CONSTRAINT `akw_suppliers_reference_unique` UNIQUE(`reference`)
);
--> statement-breakpoint
CREATE TABLE `akw_articles` (
	`id` varchar(36) NOT NULL,
	`reference` varchar(100) NOT NULL,
	`data` json NOT NULL,
	`version` int NOT NULL DEFAULT 1,
	`archived` boolean NOT NULL DEFAULT false,
	`createdBy` int NOT NULL,
	`updatedBy` int NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `akw_articles_id` PRIMARY KEY(`id`),
	CONSTRAINT `akw_articles_reference_unique` UNIQUE(`reference`)
);
--> statement-breakpoint
CREATE INDEX `akw_clients_archived_idx` ON `akw_clients` (`archived`);--> statement-breakpoint
CREATE INDEX `akw_suppliers_archived_idx` ON `akw_suppliers` (`archived`);--> statement-breakpoint
CREATE INDEX `akw_articles_archived_idx` ON `akw_articles` (`archived`);