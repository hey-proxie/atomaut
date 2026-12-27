/**
 * Test support, loaded with `--import` into the board that `runServe` starts and, through `NODE_OPTIONS`, into each node process the board starts: every other program they ask is answered in the process that asks.
 * So how many programs a run starts does not depend on how far the board and its plugin checks came before the test stopped them.
 * `herdr` has an empty session, `gh` succeeds and says nothing, and every other program fails, as on a host that has none of them.
 * A test that is about a real `gh` names it in `STARTED_PROGRAMS`, and only that one is started.
 */
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Said } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

const ANSWERS: Readonly<Record<string, Said>> = { herdr: { stdout: '{"result":{"workspaces":[],"agents":[]}}' }, gh: { stdout: "" } };

standInForFile(({ file }) => ANSWERS[file] ?? { status: 1 }, (process.env.STARTED_PROGRAMS ?? "").split(","));
