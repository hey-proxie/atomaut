#!/usr/bin/env node
import { entry } from "./host-use-program.ts";

process.exit(await entry(process.argv.slice(2)));
