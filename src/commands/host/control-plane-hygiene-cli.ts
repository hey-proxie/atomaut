#!/usr/bin/env node
// @ts-check
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: print every control-plane hygiene number fresh, measured by command, never typed once
import { main } from "../../host/control-plane-hygiene.ts";

main();
