/** The options of a test's brief: whether the ticket is planned first, and whether the lesson files are written. */
export type BriefOptions = { plan?: boolean; write?: boolean };

/** A refused request of the Lessons route, as a test lists it: where it goes, its body, and the words it is refused with. */
export type RefusedRequest = { dir: string; path: string; body: Record<string, unknown>; reason: RegExp };

/** A request to the Lessons route, as a test makes it: the state directory, the URL path, and the JSON body (empty when none). */
export type LessonsRequest = { dir: string; path: string; body?: Record<string, unknown> };
