#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: close the rows every PR merged in the window declared, riding trunk.yml's push and nightly's hourly cron
import { main } from "../close-rows-sweep.ts";

main();
