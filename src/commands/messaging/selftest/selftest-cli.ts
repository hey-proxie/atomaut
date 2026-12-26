#!/usr/bin/env node
import { main } from "../../../messaging/selftest/selftest.ts";

  // eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-top-level-await -- a top-level await waits on a cycle back to this file (see main), so the call stays a promise chain
main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
