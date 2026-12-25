import type { Fetch } from "../api/request.types.ts";

/** The props of the Tickets island: a fetch a test may give it, instead of the browser's. */
export type AppProps = Readonly<{ fetchWith?: Fetch }>;
