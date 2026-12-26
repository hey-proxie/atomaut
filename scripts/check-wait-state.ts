#!/usr/bin/env node
import { main } from "./check-wait-state-program.ts";

process.exit(main(process.argv.slice(2)));
