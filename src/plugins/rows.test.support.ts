/** Test support: what `rows.test.ts` and its end-to-end file both use. */
import { fileURLToPath } from "node:url";

export const SRC = fileURLToPath(new URL("../", import.meta.url));
