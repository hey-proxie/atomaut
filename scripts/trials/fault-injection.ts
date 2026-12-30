/**
 * Nothing here reaches a real tracker, code host, account, herdr or service, and every throwaway folder is removed.
 */
import { parseArgs } from "node:util";

import { faultInjection } from "../../src/ticket-mode/fault-injection/command.ts";

const { values } = parseArgs({ options: { scenario: { type: "string", multiple: true } } });
const { stdout, stderr, code } = await faultInjection(values.scenario);
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = code;
