/**
 * The command itself: its exit codes and its plan. The test declares its host here, with no triage block. Left to the machine's own config, a project that switches a use on would make the plan file.
 */
// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the CLI cases read a temporary log and never reach `gh`
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { withoutKeys } from "../lib/values/without-keys.ts";
import { HOME_CHECKOUT } from "../project/project-config.ts";

const HOUR = 3_600_000;
const SCRIPT = new URL("./provider-low-confidence.ts", import.meta.url).pathname;

/** `total` decisions of the routing use's `question`, `held` of them held back by the floor. */
function decisions(question: string, total: number, held: number) {
  return Array.from({ length: total }, (_, index) => {
    const answer = index < held ? { value: "no", confidence: 0.5, fellBack: true, asked: "yes", reason: "yes at 0.5, under the floor 0.7" } : { value: "no", confidence: 0.9, fellBack: false };
    return { use: "model-routing", id: "row-1", fields: ["title"], questions: [question], answers: { [question]: answer }, via: "jev", fellBack: answer.fellBack };
  });
}

function cli(arguments_: string[], environment: Record<string, string> = {}) {
  const rest = withoutKeys(process.env, "ATOMAUT_HOST");
  const result = spawnSync(process.execPath, [SCRIPT, ...arguments_], { encoding: "utf8", env: { ...rest, ...environment } });
  return { status: result.status, out: result.stdout, err: result.stderr };
}

test("the command's --question exits 0 when settled, 1 when still low and 2 when it cannot say; and with no provider the plan files nothing and says why", () => {
  const directory = temporaryDirectory("provider-low-confidence-cli-");
  const log = join(directory, "decisions");
  const at = Date.now() - HOUR;
  const lines = [...decisions("score", 24, 10), ...decisions("mechanical", 24, 1), ...decisions("few", 5, 5)]
    .map((decision) => JSON.stringify({ ...decision, at }));
  writeFileSync(log, `${lines.join("\n")}\n`);
  const check = (key: string) => cli([`--question=${key}`, "--since=1d", `--log=${log}`]);
  const settled = check("model-routing/mechanical");
  assert.equal(settled.status, 0);
  assert.match(settled.out, /settled: 1 of 24/);
  assert.equal(check("model-routing/score").status, 1);
  assert.equal(check("model-routing/few").status, 2);
  assert.equal(check("model-routing/never-asked").status, 2);
  const noProvider = join(directory, "no-provider-host.json");
  writeFileSync(noProvider, JSON.stringify({
    schema: 1, home: directory, binDir: join(directory, "bin"), primary: "a", projects: [{ id: "a", checkout: HOME_CHECKOUT }],
    gh: { workers: join(directory, "w"), leads: join(directory, "l"), leadsHeader: [], leadsWorkspaces: [] },
  }));
  const plan = cli(["--since=1d", `--log=${log}`], { ATOMAUT_HOST: noProvider });
  assert.equal(plan.status, 0);
  assert.match(plan.out, /No decision provider is declared, or no use is switched on: nothing is asked and nothing is filed\./);
  assert.doesNotMatch(plan.out, /WOULD FILE/, "10 of 24 under the floor is over the bar, so only the missing provider keeps this plan from filing");
  assert.equal(cli(["--bogus"]).status !== 0, true, "an unknown flag is refused");
});
