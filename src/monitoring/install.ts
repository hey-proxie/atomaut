#!/usr/bin/env node
import { defaultPlace, install, liveSeams, optionsOf } from "./install-program.ts";

await install(optionsOf(process.argv.slice(2)), defaultPlace(), liveSeams());
