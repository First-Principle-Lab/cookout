const POSTGRES_CHANNEL_DELETES: readonly string[] = [
  'ALTER TABLE channels ADD COLUMN deleted_at text COLLATE "C"',
  'ALTER TABLE messages ADD COLUMN channel_deleted_at text COLLATE "C"',
];

const POSTGRES_MESSAGE_DELETES: readonly string[] = [
  'ALTER TABLE messages ADD COLUMN deleted_at text COLLATE "C"',
  'ALTER TABLE messages ADD COLUMN deleted_by text COLLATE "C"',
];

const POSTGRES_THREAD_TITLES: readonly string[] = [
  'ALTER TABLE messages ADD COLUMN title text COLLATE "C"',
  'ALTER TABLE messages ADD COLUMN title_set_by text COLLATE "C"',
  'ALTER TABLE messages ADD COLUMN title_set_at text COLLATE "C"',
];

export { POSTGRES_ALERT_RECOVERY } from "./alert-migrations.ts";
export { POSTGRES_CALL_TIMES_MIGRATION } from "./deliveries.ts";
export { POSTGRES_SEARCH_MIGRATION } from "./message-migrations.ts";
export { POSTGRES_SECRETS_KEY_MIGRATION } from "./sealed-secrets.ts";
export { POSTGRES_CHANNEL_DELETES, POSTGRES_MESSAGE_DELETES, POSTGRES_THREAD_TITLES };
