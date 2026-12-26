#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: refuse when a PR's declared Closes line disagrees with what GitHub will actually close
import { main } from "./closes-mismatch-check-program.ts";

main();
