CREATE TABLE `akw_installation` (
	`id` int NOT NULL,
	`principalId` int,
	`initializedAt` timestamp,
	CONSTRAINT `akw_installation_id` PRIMARY KEY(`id`)
);
