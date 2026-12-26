#!/usr/bin/env node
// @ts-check
import { main } from "../../../install/herdr-upkeep/herdr-upkeep-rows.ts";

process.exitCode = main(process.argv.slice(2));
