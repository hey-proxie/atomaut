#!/usr/bin/env node
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { main } from "./selection-bench-program.ts";

const checkout = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
process.exit(main(process.argv.slice(2), checkout));
