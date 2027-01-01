#!/usr/bin/env node
/** The offline walkthrough of HEY-642, which needs `bwrap`: `node scripts/trials/improvement-walkthrough.ts`. What it does is in `improvement-walkthrough-program.ts`. */
import { walkthrough } from "./improvement-walkthrough-program.ts";

await walkthrough({ cases: 6, write: (text) => { process.stdout.write(text); } });
