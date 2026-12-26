#!/usr/bin/env node
// @ts-check
/** `atomaut break-check`: small faults in the lines a branch changes, and the ones no test notices (HEY-439). */
import { breakCheck } from "../break-check/command.ts";

const code = await breakCheck(process.argv.slice(2));
process.stdout.write("", () => process.exit(code));
