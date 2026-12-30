import { POSTGRES_ATTACHMENT_MEDIA_TYPES_MIGRATION } from "./attachments.ts";
import { POSTGRES_SECTIONS } from "./sidebar-sections.ts";

export { POSTGRES_MOVING_OVER_MIGRATION } from "./moving-over.ts";
export { POSTGRES_SETUP_LINKS_MIGRATION } from "./setup-links.ts";
export const POSTGRES_LATEST: readonly (readonly string[])[] = [
  POSTGRES_SECTIONS,
  POSTGRES_ATTACHMENT_MEDIA_TYPES_MIGRATION,
];
