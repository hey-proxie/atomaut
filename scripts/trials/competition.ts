#!/usr/bin/env node
import { simulateCommand } from "../../src/ticket-mode/competition/simulate.ts";

process.exit(await simulateCommand(process.argv.slice(2), (text) => process.stdout.write(text)));
