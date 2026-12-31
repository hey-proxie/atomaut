/**
 * `node scripts/journeys/run.ts [--only <id>]... [--fault <id>] [--out <folder>]`: runs the user journeys offline and reports.
 * Nothing here reaches a real tracker, code host, account, provider or service: the tests run on fakes and throwaway folders.
 */
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { catalogueOf } from "../../src/journeys/catalogue.ts";
import { journeysCommand } from "../../src/journeys/command.ts";
import { journeyHost } from "../../src/journeys/host.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const { values } = parseArgs({ options: { only: { type: "string", multiple: true }, fault: { type: "string" }, out: { type: "string" } } });
const out = values.out === undefined ? join(root, "node_modules", ".cache", "journeys") : resolve(values.out);
const { stdout, stderr, code } = journeysCommand(catalogueOf(root), { only: values.only ?? [], fault: values.fault ?? null, out }, journeyHost(root));
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = code;
