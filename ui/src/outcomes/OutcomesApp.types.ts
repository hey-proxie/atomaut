import type { Fetch } from "../api/request.types.ts";

/** The props of the Outcomes island: a fetch for a test, when the page should not use the browser's. */
export type OutcomesAppProps = Readonly<{ fetchWith?: Fetch }>;
