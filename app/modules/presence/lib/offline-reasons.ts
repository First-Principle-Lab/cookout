const offlineReasons = [
  "left",
  "session revoked",
  "session expired",
  "token rotated",
  "deactivated",
  "connection lost",
  "trigger failed",
  "wake run failed",
] as const;

type OfflineReason = (typeof offlineReasons)[number];

export { type OfflineReason, offlineReasons };
