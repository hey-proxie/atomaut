#!/usr/bin/env node
import { install, liveSeams, optionsOf } from "./install-program.ts";
import { defaultPlace } from "./place.ts";

await install(optionsOf(process.argv.slice(2)), defaultPlace(), liveSeams());
