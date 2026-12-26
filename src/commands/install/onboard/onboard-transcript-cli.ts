#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the command table's test reads this declaration only from a line comment
// command: onboard:transcript -- write onboard's whole interactive flow as a transcript for Linux and for macOS into a directory, on any host, starting no program and changing nothing on the machine
import { cli } from "../../../install/onboard/onboard-transcript.ts";

await cli();
