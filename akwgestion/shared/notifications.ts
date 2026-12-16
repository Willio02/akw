export const NOTIFICATION_LABELS = {
  queued: "Notification en attente",
  sending: "Notification en cours d’envoi",
  accepted: "Notification acceptée par Gmail",
  failed: "Notification non envoyée",
  uncertain: "Résultat de notification incertain",
  obsolete: "Notification devenue obsolète",
} as const;
export type NotificationStatus = keyof typeof NOTIFICATION_LABELS;
export type NotificationView = {
  id: string;
  status: NotificationStatus;
  attempts: number;
  acceptedAt: Date | null;
  message: string | null;
  canRetry: boolean;
};
