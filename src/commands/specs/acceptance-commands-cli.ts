#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: run a PR's own stated Acceptance/Refutation command(s) and report RAN/REFUSED/MISSING NOTHING HAS EVER RUN A ROW'S ACCEPTANCE COMMAND -- pipeline unit 2, #353. Every PR body in this repo carries an `Acceptance:` line and its own PR argues its case; the only thing that has ever executed it is the author, reporting the result in prose. `capture-check` was mandatory after any `capture-core.mjs` change and had never run once; `scorer:verify` was a security check on the one artefact this project publishes and nothing invoked it; `release:gate` was broken from the day it was written. Every one of those was found the first time something actually ran it. This is the thing that actually runs it.
import { main } from "../../specs/acceptance-commands.ts";

main();
