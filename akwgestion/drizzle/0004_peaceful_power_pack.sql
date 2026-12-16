CREATE TABLE `akw_review_notifications` (
	`id` varchar(64) NOT NULL,
	`recordId` varchar(36) NOT NULL,
	`affairId` varchar(36) NOT NULL,
	`submissionVersion` int NOT NULL,
	`kind` enum('affaire','factureClient','factureFournisseur') NOT NULL,
	`reference` varchar(200) NOT NULL,
	`submittedBy` varchar(200) NOT NULL,
	`submittedAt` varchar(40) NOT NULL,
	`status` enum('queued','sending','accepted','failed','uncertain','obsolete') NOT NULL DEFAULT 'queued',
	`attempts` int NOT NULL DEFAULT 0,
	`errorCode` varchar(64),
	`acceptedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `akw_review_notifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE INDEX `akw_review_notifications_record_idx` ON `akw_review_notifications` (`recordId`,`submissionVersion`);