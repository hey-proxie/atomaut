#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: `node scripts/host-use.ts --minutes=30 --every=25` -- what this host's leases and live runs hold, beside what it uses (HEY-446)
import { entry } from "./host-use-program.ts";

process.exit(await entry(process.argv.slice(2)));
