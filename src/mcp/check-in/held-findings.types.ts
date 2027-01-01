import type { FilingsView } from "../../ticket-mode/board-filing/route.types.ts";

/** What `GET /api/filings` answered `check_in`, and why it did not. */
export type FilingsRead = Readonly<{ value: FilingsView | null; failure: string | null }>;
