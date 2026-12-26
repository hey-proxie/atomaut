#!/usr/bin/env node
// @ts-check
import { exitWith, main, readStdin } from "../../ticket-mode/hook.ts";

exitWith(main(readStdin(), process.argv.slice(2)));
