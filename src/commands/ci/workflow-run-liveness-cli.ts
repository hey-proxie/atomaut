#!/usr/bin/env node
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// command: watchdog: did CI actually run before this commit reached main, checked automatically
import { main } from "../../ci/workflow-run-liveness.ts";

main();
