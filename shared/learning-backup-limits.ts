export const MAX_LEARNING_DRAFT_CHARS = 100_000;

// Every guided exercise can have its own draft. A UTF-16 code unit may take six
// bytes when JSON-escaped, so the complete backup has a separate byte limit.
export const MAX_COURSE_BACKUP_BYTES = 16 * 1024 * 1024;
