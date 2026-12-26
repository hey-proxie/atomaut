/**
 * Test support, loaded with `--import` into the process of the gate that `outcome-clock-gate.test.support.ts` starts: every program the gate starts is answered in that process, so the gate is the one
 * program the test starts. `gh` says what the files of the folder named in `OUTCOME_CLOCK_GATE` hold, and writes each call to `calls.log` there; every other program fails, as on a host that has none of them.
 */
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { standInForFile } from "../../lib/stand-ins/stand-in-programs.test.support.ts";
import type { Said } from "../../lib/stand-ins/stand-in-programs.test.support.types.ts";

const directory = process.env.OUTCOME_CLOCK_GATE!;
const FAILED: Said = { status: 1 };
const NO_CLOSED_ROWS = '{"data":{"repository":{"issues":{"nodes":[]}}}}';

/** The file `name` of the folder, or a failed call when it was not written. */
const fileSays = (name: string): Said => (existsSync(join(directory, name)) ? { stdout: readFileSync(join(directory, name), "utf8") } : FAILED);

/** What `gh` says to the call `asked`: the first rule that matches, as a shell `case` reads them. */
function ghSays(asked: string): Said {
  if (asked.startsWith("pr list --state open")) return fileSays("prs.json");
  if (asked.startsWith("api graphql")) return graphqlSays(asked);
  if (asked.startsWith("issue list --state open --limit 500") && existsSync(join(directory, "rows.json"))) return fileSays("rows.json");
  return asked.startsWith("pr list") || asked.startsWith("issue list") ? { stdout: "[]" } : FAILED;
}

/** What `gh api graphql` says to the call `asked`: the claimed rows before the other labels, which hold none. */
function graphqlSays(asked: string): Said {
  if (asked.includes("states:OPEN,labels:[$label]") && asked.includes("label=in-progress")) return fileSays("claimed.json");
  if (asked.includes("labels:[$label]")) return fileSays("none.json");
  const closedRows = asked.includes("issues(states:CLOSED,first:$first,orderBy") && existsSync(join(directory, "none.json"));
  return closedRows ? { stdout: NO_CLOSED_ROWS } : FAILED;
}

standInForFile(({ file, args: arguments_ }) => {
  if (file !== "gh") return FAILED;
  appendFileSync(join(directory, "calls.log"), `${arguments_.join(" ")}\n`);
  return ghSays(arguments_.join(" "));
});
