#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: compare the systemd units this repo SHIPS against the ones the agent host actually runs
import { main } from "../host-units/host-check-run.ts";

await main(import.meta.url);
