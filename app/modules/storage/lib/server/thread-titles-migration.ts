const POSTGRES_THREAD_TITLES_MIGRATION: readonly string[] = [
  'ALTER TABLE messages ADD COLUMN title text COLLATE "C"',
  'ALTER TABLE messages ADD COLUMN title_set_by text COLLATE "C"',
  'ALTER TABLE messages ADD COLUMN title_set_at text COLLATE "C"',
];

export { POSTGRES_THREAD_TITLES_MIGRATION };
