/**
 * rstest setupFile: the stand a unit test answers program starts through (`program-front.ts`) goes in before anything of a test loads, and after the spawn count.
 * LOADED BY NODE'S OWN `require`, as the count is (`test-spawn-count-setup.ts` says why): a bundled `import` would copy `child_process` before the stand is in it.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import type { Front } from "./program-front-setup.types.ts";

const front = new URL("stand-ins/program-front.ts", import.meta.url);
(createRequire(front)(fileURLToPath(front)) as Front).standInFront();
