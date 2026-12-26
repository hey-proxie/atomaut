// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * No test here reaches a real `gh`: `checkBody` is handed an injected `run`, and `pr-open.ts`'s `defaultGh`, which spawns `gh`, is never taken.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { acceptancePathsReason, cdIntoCheckout, primaryCheckoutCdReason } from "../../acceptance-commands/suite-and-checkout-commands.ts";
import type { CheckoutScript, HostRun } from "./acceptance-primary-checkout.types.ts";

const PRIMARY = "/home/agent/repos/a11y-witness";
const OTHER_REPO = "/home/agent/repos/agent-org";
const scratch = mkdtempSync(join(tmpdir(), "primary-cd-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/**
 * A row body whose Acceptance is `lines`, each its own command.
 * @param lines the commands of the Acceptance, one per line
 * @param extra text placed before the Open-check section, `""` for none
 */
function rowBody(lines: string[], extra = ""): string {
  return `## Region\n\n\`\`\`\nscripts/x.mjs\n\`\`\`\n\n## Acceptance\n\n\`\`\`bash\n${lines.join("\n")}\n\`\`\`\n\n${extra}## Open-check\n\nfalse today.\n`;
}

const FOUND_ON_4220 = [
  "cd /home/agent/repos/a11y-witness && node scripts/pnpm.mjs install --frozen-lockfile",
  "cd /home/agent/repos/a11y-witness && npx rstest run --config scripts/rstest/rstest.config.ts --include packages/nvda-speech/x.test.ts",
  "bash -c 'cd /home/agent/repos/a11y-witness && test \"$(grep -c releasablePaths.*packages/nvda-speech/ .agent-org/project.json)\" = 1'",
];

/** The fixture tracker: open rows, each `[number, body]`. */
const OPEN_ROWS: [number, string][] = [
  [4220, rowBody(FOUND_ON_4220)],
  [4219, rowBody([FOUND_ON_4220[0]])],
  [4259, rowBody([FOUND_ON_4220[1]])],
  [4261, rowBody([FOUND_ON_4220[2]])],
];

test("CONTROL (a): every open row of the fixture tracker is refused, and the population is the one the transcript gives", () => {
  assert.equal(OPEN_ROWS.length, 4, "the positive control: an empty population would pass the assertion below");
  assert.ok(OPEN_ROWS.length >= 3 && OPEN_ROWS[0][1].includes(FOUND_ON_4220[2]));
  const accepted = OPEN_ROWS.filter(([, body]) => primaryCheckoutCdReason(body, "row-file", { primaryCheckout: PRIMARY }) === null);
  assert.deepEqual(accepted.map(([number]) => number), [], "a row that cds into the primary checkout was accepted");
});

test("the refusal names the line, says CI has no such path, that the primary checkout lacks the change, and the remedy", () => {
  const reason = primaryCheckoutCdReason(OPEN_ROWS[0][1], "row-file", { primaryCheckout: PRIMARY }) ?? "";
  for (const line of FOUND_ON_4220) assert.ok(reason.includes(line), `does not name: ${line}`);
  assert.match(reason, /CI has no such path/);
  assert.match(reason, /carries the change only after the merge/);
  assert.match(reason, /Drop the `cd` and run the command from the repository root/);
});

test("both spellings are caught: bare `cd <path> &&`, and the same inside `bash -c '...'` (and a double-quoted one)", () => {
  assert.equal(cdIntoCheckout(FOUND_ON_4220[0], PRIMARY), PRIMARY);
  assert.equal(cdIntoCheckout(FOUND_ON_4220[2], PRIMARY), PRIMARY);
  assert.equal(cdIntoCheckout(`bash -c "cd ${PRIMARY}/ && ls"`, PRIMARY), PRIMARY);
  assert.equal(cdIntoCheckout(`cd '${PRIMARY}' && ls`, PRIMARY), PRIMARY);
  assert.equal(cdIntoCheckout(`true; cd ${PRIMARY}/packages/x && ls`, PRIMARY), `${PRIMARY}/packages/x`, "a subdirectory is the same checkout");
});

test("what is NOT the primary checkout is not caught: another repository, a sibling that shares the prefix, prose, a worktree", () => {
  assert.equal(cdIntoCheckout(`cd ${OTHER_REPO} && node --test x.test.ts`, PRIMARY), null);
  assert.equal(cdIntoCheckout(`cd ${PRIMARY}-extra && ls`, PRIMARY), null, "a prefix of the string is not a prefix of the path");
  assert.equal(cdIntoCheckout(`echo "cd ${PRIMARY} && ls"`, PRIMARY), null, "a cd inside an echo is prose");
  assert.equal(cdIntoCheckout("cd /home/agent/repos/wt-4322 && ls", PRIMARY), null);
  assert.equal(cdIntoCheckout("pnpm --prefix /home/agent/repos/a11y-witness test", PRIMARY), null, "--prefix is not claimed by this row");
});

test("CONTROL (b): a `cd` into a DIFFERENT repository's checkout with a `Hand-run:` line is accepted", () => {
  const body = rowBody([`cd ${OTHER_REPO} && node --import tsx --test src/x.test.ts`], "Hand-run: the host owner runs it in the tool's clone.\n\n");
  assert.equal(primaryCheckoutCdReason(body, "row-file", { primaryCheckout: PRIMARY }), null);
});

test("CONTROL (c): the same row without the declaration keeps today's verdict -- the check adds nothing for another repository", () => {
  const body = rowBody([`cd ${OTHER_REPO} && node --import tsx --test src/x.test.ts`]);
  assert.equal(primaryCheckoutCdReason(body, "row-file", { primaryCheckout: PRIMARY }), null);
  const dependencies = { exists: () => true, trackedDirs: ["src"], regionEntries: [] };
  assert.equal(acceptancePathsReason(body, "row-file", { ...dependencies, primaryCheckout: PRIMARY }),
    acceptancePathsReason(body, "row-file", { ...dependencies, primaryCheckout: null }));
});

test("a `Hand-run:` declaration keeps its meaning for the primary checkout too: a human runs it, so it is not refused", () => {
  const body = rowBody([FOUND_ON_4220[0]], "Hand-run: the host runs it in the primary checkout, by design.\n\n");
  assert.equal(primaryCheckoutCdReason(body, "row-file", { primaryCheckout: PRIMARY }), null);
});

test("`null` is `cannot tell` (no host declaration, as on CI): the check is skipped rather than passed as a refusal", () => {
  assert.equal(primaryCheckoutCdReason(OPEN_ROWS[0][1], "row-file", { primaryCheckout: null }), null);
});

test("the seam `row-file` already calls, `acceptancePathsReason`, carries the refusal, and a clean row is untouched by it", () => {
  const dependencies = { exists: () => true, trackedDirs: ["src"], regionEntries: [] };
  assert.match(acceptancePathsReason(OPEN_ROWS[0][1], "row-file", { ...dependencies, primaryCheckout: PRIMARY }) ?? "", /REFUSING -- the Acceptance `cd`s into this project's own primary checkout/);
  assert.equal(acceptancePathsReason(rowBody(["node --test src/x.test.ts"]), "row-file", { ...dependencies, primaryCheckout: PRIMARY }), null);
});

const HERE = fileURLToPath(new URL(".", import.meta.url));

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

/**
 * Runs `script(checkout)` in a child whose host declares a primary project checked out at a fresh scratch directory.
 * The host is read once per process, at import, so each declaration runs in a child.
 * @param script the code the child runs, given the checkout's path
 */
function underHost(script: CheckoutScript): HostRun {
  const checkout = mkdtempSync(join(scratch, "checkout-"));
  mkdirSync(join(checkout, ".agent-org"));
  mkdirSync(join(checkout, "roles"));
  writeFileSync(join(checkout, "roles/sessions.json"), JSON.stringify({ live: [{ name: "ceo" }], retired: [] }));
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(DECLARATION));
  const hostFile = join(scratch, `host-${basename(checkout)}.json`);
  writeFileSync(hostFile, JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
  }));
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script(checkout)], {
    cwd: HERE, encoding: "utf8", env: { ...process.env, ATOMAUT_HOST: hostFile },
  });
  return { status: run.status, out: `${run.stdout}${run.stderr}` };
}

test("the path is read from the host's declaration: a project checked out ELSEWHERE is protected, and a11y-witness's path is then just a path", () => {
  const result = underHost((checkout) => `import { primaryCheckoutCdReason as r } from "../../acceptance-commands/suite-and-checkout-commands.ts";
    const own = ${JSON.stringify(rowBody(["cd CHECKOUT && ls"]))}.replace("CHECKOUT", ${JSON.stringify(checkout)});
    const other = ${JSON.stringify(rowBody([FOUND_ON_4220[0]]))};
    console.log(JSON.stringify([r(own, "t") !== null, r(other, "t") !== null]));`);
  assert.equal(result.status, 0, result.out);
  assert.equal(result.out.trim().split("\n").pop(), "[true,false]");
});

/**
 * The body is no longer an acceptance source, so the child hands `checkBody` the body as the file its diff adds under `.acceptance/`.
 */
const ACCEPTANCE_FILE_DIFF_SOURCE = `const ACCEPTANCE_FILE_DIFF = (body) => ({ diff: { ok: true, files: [".acceptance/agent~example-1.md"], added: [".acceptance/agent~example-1.md"] }, readFile: () => body });`;

test("`pr-open`'s `checkBody` refuses an Acceptance that cds into the primary checkout before the command runs, naming the same remedy", () => {
  const result = underHost((checkout) => String.raw`import { checkBody } from "../../pulls/pr-open.ts";
    ${ACCEPTANCE_FILE_DIFF_SOURCE}
    let ran = 0;
    const body = "Acceptance: cd " + ${JSON.stringify(checkout)} + " && ls\n\nCloses: none -- test\n";
    const verdict = checkBody(body, { run: () => { ran++; return 0; }, ...ACCEPTANCE_FILE_DIFF(body) });
    console.log(JSON.stringify({ ok: verdict.ok, ran, line: verdict.lines.join(" ") }));`);
  assert.equal(result.status, 0, result.out);
  const verdict = JSON.parse(result.out.trim().split("\n").pop() ?? "{}");
  assert.equal(verdict.ok, false);
  assert.equal(verdict.ran, 0, "the command was run for real before being refused");
  assert.match(verdict.line, /Drop the `cd` and run the command from the repository root/);
});

test("`pr-open`'s `checkBody` still lets a Hand-run-declared `cd` into the primary checkout through to the command", () => {
  const result = underHost((checkout) => String.raw`import { checkBody } from "../../pulls/pr-open.ts";
    ${ACCEPTANCE_FILE_DIFF_SOURCE}
    let ran = 0;
    const body = "Acceptance: cd " + ${JSON.stringify(checkout)} + " && ls\n\nHand-run: the host reads the primary checkout\n\nCloses: none -- test\n";
    const verdict = checkBody(body, { run: () => { ran++; return 0; }, ...ACCEPTANCE_FILE_DIFF(body) });
    console.log(JSON.stringify({ ran, line: verdict.lines.join(" ") }));`);
  assert.equal(result.status, 0, result.out);
  assert.equal(JSON.parse(result.out.trim().split("\n").pop() ?? "{}").line.includes("Drop the `cd`"), false);
});
