#!/usr/bin/env node
import { main } from "../../../messaging/selftest/selftest.ts";

process.exitCode = await main(process.argv.slice(2));
