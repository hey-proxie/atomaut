#!/usr/bin/env node
import { main } from "./reply-cli-program.ts";

process.exitCode = await main(process.argv.slice(2));
