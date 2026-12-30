#!/usr/bin/env node
import { main } from "./lint/lint-types-program.ts";

process.exit(await main(process.argv.slice(2)));
