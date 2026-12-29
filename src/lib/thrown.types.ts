/** What was thrown, read as the object it may be: an error from Node or from a child process carries some of these, and none is promised. */
export type ThrownFields = { message?: unknown; code?: unknown; status?: unknown; stderr?: unknown; stdout?: unknown; field?: unknown; killed?: unknown };
