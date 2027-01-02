/** `node scripts/herdr-core/download.ts <file>`: the pinned archive, written only when its sum is right. CI runs it before the tests, which are off the network. */
import { writeFileSync } from "node:fs";

import { assertPinned, OWN_STEPS } from "./fetch.ts";
import { hcArchiveUrl, hcTarget } from "./pin.ts";

const [file] = process.argv.slice(2);
if (file === undefined) throw new Error("usage: node scripts/herdr-core/download.ts <file>");
const target = hcTarget(process.platform, process.arch);
const bytes = await OWN_STEPS.download(hcArchiveUrl(target));
assertPinned(bytes, target);
writeFileSync(file, bytes);
