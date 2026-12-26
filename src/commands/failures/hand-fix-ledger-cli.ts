#!/usr/bin/env node
// @ts-check
import { main } from "../../failures/hand-fix-ledger.ts";

process.exitCode = main();
