#!/usr/bin/env node
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { entry } from "./check-changed/check-changed-program.ts";

const checkout = join(dirname(fileURLToPath(import.meta.url)), "..");
process.exit(await entry(process.argv.slice(2), checkout));
