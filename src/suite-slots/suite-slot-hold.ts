#!/usr/bin/env node
import { main } from "./suite-slot-hold-program.ts";

process.exit(await main(process.argv.slice(2)));
