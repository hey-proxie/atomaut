#!/usr/bin/env node
import { main } from "./scan-program.ts";

await main(process.argv.slice(2));
