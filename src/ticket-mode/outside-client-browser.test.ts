/**
 * The pages' bundle holds `outside-client.ts` (run detail reaches it through `crash-retry.ts`), and in a browser a `node:` import is an empty object. A module of its graph that uses one as it loads stops every
 * page from drawing, which the page tests report only as one time-out after another (HEY-272).
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

/** Loads the two `node:` modules of the graph as a browser build does: the names are there, and hold nothing. */
const AS_A_BROWSER = `import { registerHooks } from "node:module";
const EMPTY = { "node:async_hooks": "export const AsyncLocalStorage = undefined;", "node:path": "export const basename = undefined;" };
registerHooks({
  resolve: (specifier, context, next) => (specifier in EMPTY ? { url: "data:text/javascript," + EMPTY[specifier], shortCircuit: true } : next(specifier, context)),
});`;

test("HEY-272: the outside client loads where node:async_hooks is empty, as in the pages' bundle", () => {
  const client = new URL("./outside-client.ts", import.meta.url).href;
  const load = spawnSync(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(AS_A_BROWSER)}`, "--input-type=module", "--eval", `await import(${JSON.stringify(client)});`], { encoding: "utf8" });
  assert.equal(load.status, 0, load.stderr);
});
