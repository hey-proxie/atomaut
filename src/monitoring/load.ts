#!/usr/bin/env node
import { main } from "./load-program.ts";

await main(process.argv.slice(2));
