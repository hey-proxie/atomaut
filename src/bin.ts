#!/usr/bin/env node
import { main } from "./bin/bin-program.ts";

await main(process.argv.slice(2));
