#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: messaging:selftest -- send ONE synthetic inbound through the chairman's path (listen, queue, seat, back) and judge the result.
import { main } from "../../../messaging/selftest/selftest.ts";

  // eslint-disable-next-line unicorn/prefer-await, unicorn/prefer-top-level-await -- a top-level await waits on a cycle back to this file (see main), so the call stays a promise chain
main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
});
