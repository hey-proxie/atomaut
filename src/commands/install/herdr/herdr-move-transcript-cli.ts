#!/usr/bin/env node
// @ts-check
import { main } from "../../../install/herdr/herdr-move-transcript.ts";

process.exitCode = await main(process.argv.slice(2));
