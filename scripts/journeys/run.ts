/**
 * `node scripts/journeys/run.ts [--only <id>]... [--fault <id>] [--out <folder>]`: runs the user journeys offline and reports.
 * Nothing here reaches a real tracker, code host, account, provider or service: the tests run on fakes and throwaway folders.
 */
import { fileURLToPath } from "node:url";

import { catalogueOf } from "../../src/journeys/catalogue.ts";
import { journeysCommand } from "../../src/journeys/command.ts";
import { journeyHost } from "../../src/journeys/host.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { stdout, stderr, code } = journeysCommand(catalogueOf(root), process.argv.slice(2), journeyHost(root));
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = code;
