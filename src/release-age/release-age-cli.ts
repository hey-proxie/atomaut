#!/usr/bin/env node
import { registryPublishedAt } from "./release-age.ts";
import { gitShow, runCli } from "./release-age-cli-program.ts";

process.exitCode = await runCli({ argv: process.argv.slice(2), show: gitShow, published: registryPublishedAt(), now: Date.now, say: (line) => console.log(line) });
