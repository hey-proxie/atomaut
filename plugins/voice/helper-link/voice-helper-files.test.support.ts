/** What `voice-helper-package.test.ts` and `voice-helper-build.e2e.test.ts` both use. */

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { temporaryDirectoryForFile } from "../../../src/lib/temporary-fixture.ts";

export const helper = new URL("../helper/", import.meta.url).pathname;

export const read = (name: string) => readFileSync(join(helper, name), "utf8");

export const scratch = temporaryDirectoryForFile("voice-helper-build-");

export const PATH_OF_PLAIN_TOOLS = "/usr/bin:/bin";
