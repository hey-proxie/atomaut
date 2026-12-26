#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: session:claim -- the person's own interactive session claims the checkout it stands in, so `pr:open` can label its pull request (A11-464)
import { main } from "../../claims/session-claim.ts";

main();
