#!/usr/bin/env node
import { install, optionsOf, defaultPlace, liveSeams } from "./install-program.ts";

await install(optionsOf(process.argv.slice(2)), defaultPlace(), liveSeams());
