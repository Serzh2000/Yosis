export const MAX_SOURCE_BYTES = 2 * 1024 * 1024;
export const MAX_BENCH_BYTES = 512 * 1024;

// JSON may encode a single source byte as six characters (e.g. a control
// character). The bench is measured as JSON already. Leave room for the file
// names, project metadata and request envelope, separately from content limits.
export const MAX_PROJECT_JSON_BYTES = 6 * MAX_SOURCE_BYTES + MAX_BENCH_BYTES + 512 * 1024;
