#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: check a PR touching a corpus-invalidating path named the facts its own body must state
import { main } from "../../ownership/owned-path-signoff.ts";

main();
