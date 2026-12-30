#!/usr/bin/env node
// @ts-check
import { HOST_CHECK_HELP } from "../host-units/host-check/host-check-help.ts";

if (process.argv.slice(2).includes("--help")) process.stdout.write(HOST_CHECK_HELP);
else {
  const { main } = await import("../host-units/host-check-run.ts");
  await main(import.meta.url);
}
