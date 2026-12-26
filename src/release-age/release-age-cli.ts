#!/usr/bin/env node
import { runCli, gitShow } from "./release-age-cli-program.ts";
import { registryPublishedAt } from "./release-age.ts";

process.exitCode = await runCli({ argv: process.argv.slice(2), show: gitShow, published: registryPublishedAt(), now: Date.now, say: (line) => console.log(line) });
