#!/usr/bin/env node
import { replayFromArguments } from "./replay-wide-searches-program.ts";

await replayFromArguments(process.argv.slice(2));
