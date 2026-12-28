/** The cases of `acceptance-primary-checkout.test.ts` that read the path from a host's declaration, which is read once per process. One child answers the three. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { temporaryDirectoryForFile } from "../../lib/temporary-fixture.ts";
import type { HostAnswers, SharedAnswers } from "./acceptance-primary-checkout.types.ts";

const scratch = temporaryDirectoryForFile("primary-cd-");
const FOUND_ON_4220 = [
  "cd /home/agent/repos/a11y-witness && node scripts/pnpm.mjs install --frozen-lockfile",
  "cd /home/agent/repos/a11y-witness && npx rstest run --config scripts/rstest/rstest.config.ts --include packages/nvda-speech/x.test.ts",
  "bash -c 'cd /home/agent/repos/a11y-witness && test \"$(grep -c releasablePaths.*packages/nvda-speech/ .agent-org/project.json)\" = 1'",
];

/** The smallest project declaration the tool's modules read at import: a project of nobody's, so nothing here is a11ign's. */
const DECLARATION = {
  schema: 1,
  roles: { dir: "roles" },
  tracker: [{ key: "", repo: "acme/widgets", board: { owner: "acme", number: 1 } }],
  code: [{ key: "", repo: "acme/widgets" }],
  units: { prefix: "acme-", boardReportWorkflow: "board.yml", own: [] },
  vocabulary: {
    labels: { backlog: "backlog", needsChairman: "needs:chairman", outOfRelease: "out-of-release", blocked: "blocked" },
    prefixes: { lane: "lane:", session: "session:", answer: "answer:" },
    milestones: { roadToVersionOne: "Road to one", outOfRelease: "Out of release" },
    lanesFile: "lanes.json",
    templateFields: { acceptance: "Acceptance", closes: "Closes", fleet: "Fleet" },
    fleetQuestion: "Does it need the fleet?",
    resources: [],
  },
};

const answers: SharedAnswers = {};
const answered = (): HostAnswers => (answers.read ??= underHost());

/** Runs {@link script} in one child whose host declares a primary project checked out at a fresh scratch directory. */
function underHost(): HostAnswers {
  const checkout = join(scratch, "checkout");
  mkdirSync(join(checkout, ".agent-org"), { recursive: true });
  mkdirSync(join(checkout, "roles"));
  writeFileSync(join(checkout, "roles/sessions.json"), JSON.stringify({ live: [{ name: "ceo" }], retired: [] }));
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(DECLARATION));
  const hostFile = join(scratch, `host-${basename(checkout)}.json`);
  writeFileSync(hostFile, JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
  }));
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script(checkout)], {
    cwd: fileURLToPath(new URL(".", import.meta.url)), encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: hostFile },
  });
  assert.equal(run.status, 0, `${run.stdout}${run.stderr}`);
  return JSON.parse(run.stdout.trim().split("\n").pop() ?? "{}") as HostAnswers;
}

/**
 * What the child asks under the host that declares `checkout` its primary project: the reading of the path, and `pr-open`'s `checkBody` over a `cd` into it with and without `Hand-run:`. The body is no longer an
 * acceptance source, so `checkBody` is handed it as the file its diff adds under `.acceptance/`.
 * @param checkout the declared checkout
 */
function script(checkout: string): string {
  return String.raw`import { primaryCheckoutCdReason as r } from "../../acceptance-commands/suite-and-checkout-commands/checkout-tsx-and-token-refusals.ts";
    import { checkBody } from "../../pulls/pr-open.ts";
    const diffOf = (body) => ({ diff: { ok: true, files: [".acceptance/agent~example-1.md"], added: [".acceptance/agent~example-1.md"] }, readFile: () => body });
    const checked = (body) => { let ran = 0; const verdict = checkBody(body, { run: () => { ran++; return 0; }, ...diffOf(body) }); return { ok: verdict.ok, ran, line: verdict.lines.join(" ") }; };
    const own = ${JSON.stringify(rowBody(["cd CHECKOUT && ls"]))}.replace("CHECKOUT", ${JSON.stringify(checkout)});
    const other = ${JSON.stringify(rowBody([FOUND_ON_4220[0]]))};
    const elsewhere = [r(own, "t") !== null, r(other, "t") !== null];
    const refused = checked("Acceptance: cd " + ${JSON.stringify(checkout)} + " && ls\n\nCloses: none -- test\n");
    const handRun = checked("Acceptance: cd " + ${JSON.stringify(checkout)} + " && ls\n\nHand-run: the host reads the primary checkout\n\nCloses: none -- test\n");
    console.log(JSON.stringify({ elsewhere, refused, handRun }));`;
}

/**
 * A row body whose Acceptance is `lines`, each its own command.
 * @param lines the commands of the Acceptance, one per line
 */
function rowBody(lines: string[]): string {
  return `## Region\n\n\`\`\`\nscripts/x.mjs\n\`\`\`\n\n## Acceptance\n\n\`\`\`bash\n${lines.join("\n")}\n\`\`\`\n\n## Open-check\n\nfalse today.\n`;
}

test("the path is read from the host's declaration: a project checked out ELSEWHERE is protected, and a11y-witness's path is then just a path", () => {
  assert.deepEqual(answered().elsewhere, [true, false]);
});

test("`pr-open`'s `checkBody` refuses an Acceptance that cds into the primary checkout before the command runs, naming the same remedy", () => {
  const verdict = answered().refused;
  assert.equal(verdict.ok, false);
  assert.equal(verdict.ran, 0, "the command was run for real before being refused");
  assert.match(verdict.line, /Drop the `cd` and run the command from the repository root/);
});

test("`pr-open`'s `checkBody` still lets a Hand-run-declared `cd` into the primary checkout through to the command", () => {
  assert.equal(answered().handRun.line.includes("Drop the `cd`"), false);
});
