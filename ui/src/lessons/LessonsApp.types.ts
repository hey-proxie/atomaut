import type { Fetch } from "../api/request.types.ts";

/** The props of the Lessons island: `fetchWith` is for a test. */
export type LessonsAppProps = Readonly<{ fetchWith?: Fetch }>;
