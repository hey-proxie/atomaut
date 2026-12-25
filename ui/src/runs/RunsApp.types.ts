import type { Fetch } from "../api/request.types.ts";

/** The props of the Runs island: the fetch a test gives in place of the browser's. */
export type RunsAppProps = Readonly<{ fetchWith?: Fetch }>;
