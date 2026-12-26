#!/usr/bin/env node
import { main } from "./ask-ceo-program.ts";

process.exitCode = await main(process.argv.slice(2));
