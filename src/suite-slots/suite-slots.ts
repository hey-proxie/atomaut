#!/usr/bin/env node
// @ts-check
import { main } from "./suite-slots-program.ts";

process.exit(await main(process.argv.slice(2)));
