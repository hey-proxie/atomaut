#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: pnpm run prompt:session <label> "<text>"   (text may also come on stdin)
import { main } from "./prompt-session-program.ts";

main();
