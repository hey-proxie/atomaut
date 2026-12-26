/** What `review-attribution.test.ts` and `review-attribution.e2e.test.ts` both use. */
import { fileURLToPath } from "node:url";

/** The tool's own door script, not the project's copy of it. */
export const DOOR = fileURLToPath(new URL("../../../plugins/github/reviewer/pr-review-verdict.sh", import.meta.url));
