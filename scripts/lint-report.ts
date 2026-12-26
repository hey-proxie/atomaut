#!/usr/bin/env node
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "./lint-report-program.ts";

const checkout = join(dirname(fileURLToPath(import.meta.url)), "..");
process.exit(main(process.argv.slice(2), checkout));
