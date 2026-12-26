// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- nothing here reaches `gh` or `herdr`: the roster is an injected argument and the one delivery goes through a recording `run`

/**
 * This file reaches no `gh`, because the token-less acceptance job refuses a file that does and verifies nothing. The eight families are typed here, not read from the brief, so a brief that drops one fails. A spawned spare starts knowing nothing, and `engineerRoles()` lists addresses only, so a roster-only check would leave `worker-9` untold. The roster is compared by equality, since a count floor would not show that the roster is right. The lab's CLAUDE.md names its paths from the package root, so a path may be named from the repository's root or from the file's own directory.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { dirname, relative } from "node:path";
import { addressed, deliver } from "../../wake/fyi-queue.ts";
import { engineerRoles } from "../../wake/pull-request-spawn-orders.ts";
import { engineerBrief } from "../../wake/session-endings.ts";
import { HOME_CHECKOUT } from "../../project/project-config.ts";
import { trackedTopLevelDirectories } from "../../specs/region-paths.ts";
import { startedPanes } from "../started-programs/started-pane.ts";
import type { SessionsFile } from "./wake-engineer-brief.types.ts";

const ROOT = HOME_CHECKOUT;
const read = (repositoryPath: string) => readFileSync(`${ROOT}/${repositoryPath}`, "utf8");
const SESSIONS = JSON.parse(read(".agent-org/roles/sessions.json")) as SessionsFile;
/** Derived, not listed: a role the project adds is a singleton without this file being edited. */
const SINGLETONS = new Set(SESSIONS.live.filter((s) => s.role !== "engineer" && s.family === undefined).map((s) => s.name));
const ROLES_DIR = ".agent-org/roles";
const ORDER = { session: "engineers", prompt: "claim row 1 as `<you>`" };
const BRIEF_LINE = new RegExp(engineerBrief().replaceAll(".", String.raw`\.`));

/** These subtests read the project's own engineer brief, nested CLAUDE.md files and live roster, which the fixture project lacks, so they skip there. */
const SKIP_FIXTURE = trackedTopLevelDirectories().includes("packages") ? false
  : "the fixture project has no engineer brief, no packages/lab or packages/judge CLAUDE.md, and a roster of its own: these assert a11ign's own briefs and live roster, which only the a11ign checkout carries";

test("an engineer label's first message names the engineer brief", { skip: SKIP_FIXTURE }, () => {
  assert.equal(engineerBrief(), `${ROLES_DIR}/engineer.md`);
  assert.ok(existsSync(`${ROOT}/${engineerBrief()}`), "the file the line names exists");
  const message = addressed(ORDER, "worker-6", { engineers: ["worker-6"] });
  assert.match(message, BRIEF_LINE);
  assert.match(message, /claim row 1 as `worker-6`/, "and the order's own text, with <you> substituted, survives");
});

test("the positive control: with an EMPTY roster nobody is told, so the line is the roster's doing", () => {
  assert.doesNotMatch(addressed(ORDER, "worker-6", { engineers: [], families: [] }), BRIEF_LINE);
  assert.doesNotMatch(addressed(ORDER, "worker-3", { engineers: ["worker-7"] }), BRIEF_LINE, "membership, not the label's shape");
});

test("#2403: a SPARE-FAMILY member is told, though no address in the roster names it", () => {
  assert.ok(!engineerRoles().includes("worker-9"), "the positive control: worker-9 is in no listed address");
  assert.match(addressed(ORDER, "worker-9"), BRIEF_LINE, "worker-9, roster and families read from sessions.json");
  assert.match(addressed(ORDER, "worker-12"), BRIEF_LINE, "worker-12: a number nobody committed");
  assert.doesNotMatch(addressed(ORDER, "worker-9", { engineers: [], families: [] }), BRIEF_LINE, "the family is the doing, not the label");
  assert.doesNotMatch(addressed(ORDER, "worker-3"), BRIEF_LINE, "below the family's `from` names no engineer role");
  assert.doesNotMatch(addressed(ORDER, "worker-09"), BRIEF_LINE, "a second spelling of worker-9 is not a member");
});

test("the singletons and a reviewer are NOT told, whatever roster is supplied or read", () => {
  const notEngineers = SESSIONS.live.filter((s) => s.role !== "engineer").map((s) => s.name);
  for (const name of ["ceo", "orchestrator", "product-manager"]) {
    assert.ok(notEngineers.includes(name), `the positive control for the loop below: ${name} is among the non-engineer roles`);
  }
  for (const label of [...notEngineers, "reviewer", "reviewer-2"]) {
    assert.doesNotMatch(addressed(ORDER, label, { engineers: ["worker-6"] }), BRIEF_LINE, `${label}, with an injected roster`);
    assert.doesNotMatch(addressed(ORDER, label), BRIEF_LINE, `${label}, with the roster read from sessions.json`);
  }
});

test("#2505: sessions.json lists NO standing engineer address, so the roster READ is empty and the family is the population", { skip: SKIP_FIXTURE }, () => {
  const engineers = engineerRoles();
  assert.deepEqual(engineers,
    SESSIONS.live.filter((s) => s.family === undefined).map((s) => s.name).filter((n) => !SINGLETONS.has(n)),
    "the engineer addresses are every live session that is not a singleton and not a family (#2403)");
  assert.deepEqual(engineers, [], "the three standing engineers are retired, not live (#2505)");
  for (const name of ["worker-capture", "worker-judge", "worker-tooling"]) {
    assert.deepEqual(SESSIONS.retired.find((r) => r.name === name), { name, retiredBy: "#2505" }, `${name} is retired by #2505`);
    assert.ok(SESSIONS.live.every((s) => s.name !== name), `${name} is not live`);
  }
});

test("the delivery path carries the line: what herdr is handed is the addressed text", () => {
  const prompts: string[][] = [];
  const pane = startedPanes();
  const run = (commandArguments: string[]) => {
    prompts.push(commandArguments);
    const answered = pane(commandArguments);
    if (answered !== null) return answered;
    return commandArguments.join(" ").includes("workspace create")
      ? JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } }) : "{}";
  };
  const held = ["worker-capture", "worker-judge", "worker-tooling"].map((label) => ({ label, status: "working" }));
  const rowOrder = { session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131",
    prompt: "Ready row #2131 is unclaimed." };
  const got = deliver([rowOrder], { agents: held, roster: ["worker-capture", "worker-judge", "worker-tooling"] }, { run });
  assert.deepEqual(got.sent, [`worker-2131 <- ${rowOrder.causeKey} (STARTED sonnet/high)`], `it was delivered: ${JSON.stringify(got)}`);
  const prompt = prompts.find((a) => a[3] === "prompt" && a[4] === "worker-2131" && a[5] !== "/clear");
  assert.match(String(prompt?.[5]), BRIEF_LINE);
});

test("#2538 the brief line is the FIRST order's: a follow-up to a live instance does not repeat it", () => {
  const prompts: string[][] = [];
  const run = (commandArguments: string[]) => { prompts.push(commandArguments); return "{}"; };
  const engineerOrder = { session: "worker-4", causeKey: "worker-4/rework/1", prompt: "rework #1" };
  const got = deliver([engineerOrder], { agents: [{ label: "worker-4", status: "idle" }], roster: engineerRoles() }, { run });
  assert.deepEqual(got.sent, [`worker-4 <- ${engineerOrder.causeKey} (no clear)`], `it was delivered: ${JSON.stringify(got)}`);
  const prompt = prompts.find((a) => a[3] === "prompt" && a[4] === "worker-4" && a[5] !== "/clear");
  assert.ok(prompt, "the order was typed, so the absence below is not an empty run");
  assert.doesNotMatch(String(prompt[5]), BRIEF_LINE);
  assert.match(addressed(engineerOrder, "worker-4"), BRIEF_LINE, "CONTROL: the full form for the same label DOES carry it");
});

/**
 * The `>`-quoted block that opens with the ban sentence: a brief's own words, not a list this file retypes.
 * @param text the engineer brief's full text
 */
function banBlock(text: string): string {
  const lines = text.split("\n");
  const start = lines.findIndex((line) => line.startsWith("> Do not run anything that reaches the fleet or the lab"));
  assert.ok(start !== -1, "the brief carries a ban block");
  const block: string[] = [];
  for (let i = start; i < lines.length && lines[i].startsWith(">"); i++) block.push(lines[i]);
  return block.join("\n");
}
/**
 * Every command family the block names, such as `fleet:*` or `evidence:check`. A family may be spelled as the command a person types, `pnpm run worker:*`, so the ban cannot be read as covering `atomaut worker:state`.
 * @param block the ban block's text, as `banBlock` returns it
 */
const families = (block: string) => block.matchAll(/`(?:pnpm run )?([a-z]+:[a-z*][a-z:*-]*)`/g).map((m) => m[1]).toArray();
/** The one command a routed pool runs, which the shared brief never copies. */
const EXCEPTION = "lab:job";

test("#2505: the two briefs the ban was derived from are GONE, and the engineer brief names every family the row measured", { skip: SKIP_FIXTURE }, () => {
  for (const gone of ["worker-capture.md", "worker-judge.md"]) {
    assert.ok(!existsSync(`${ROOT}/${ROLES_DIR}/${gone}`), `${gone} was deleted by the retirement row`);
  }
  const brief = read(engineerBrief());
  const derived = families(banBlock(brief));
  for (const family of ["fleet:*", "fleet:deploy", "fleet:provision", "lab:*", "lab:stop", "lab:status", "training:capture*",
    "worker:*", "evidence:check", "gate:stability", "capture:check"]) {
    assert.ok(derived.includes(family), `the engineer brief's ban block names ${family}`);
  }
  assert.ok(!derived.includes(EXCEPTION), "and the exception a routed pool holds is not among them");
});

test("the engineer brief carries the ban with NO exception, and never the words `lab:job`", { skip: SKIP_FIXTURE }, () => {
  const brief = read(engineerBrief());
  assert.ok(!brief.includes(EXCEPTION), "the exception is a privilege of a routed pool, not of every engineer");
  assert.match(brief, /total, with no exception/i);
  assert.ok(banBlock(brief).includes("`lab:*`"), "the family the exception lives in is banned whole");
});

test("the family points at the engineer brief, and every live engineer's brief exists", { skip: SKIP_FIXTURE }, () => {
  const brief = (name: string) => SESSIONS.live.find((s) => s.name === name)?.brief;
  const shared = `${ROLES_DIR}/engineer.md`;
  assert.ok(shared === engineerBrief(), "the field's path is the one addressed() names");
  assert.equal(brief("worker-<n>"), shared, "worker-<n>");
  assert.equal(SESSIONS.live.filter((s) => s.family !== undefined).length, 1,
    "the positive control: the family entry is the one `worker-<n>` was read from");
  const engineers = SESSIONS.live.values().filter((session) => session.role === "engineer");
  for (const s of engineers) {
    assert.ok(s.brief !== null && existsSync(`${ROOT}/${s.brief}`), `${s.name}'s brief exists`);
  }
});

const NESTED = [
  { file: "packages/lab/CLAUDE.md", heading: /^## Reading captures back/m,
    governs: ["packages/lab/src/capture", "packages/lab/src/training/corpus-settled.mjs"] },
  { file: "packages/judge/CLAUDE.md", heading: /^## The judge/m,
    governs: ["packages/judge/src/rules.ts", "packages/judge/src/criterion-coverage.ts"] },
];
const FAMILIES = SESSIONS.live.flatMap((s) => (s.family === undefined ? [] : [s.family]));
const SESSION_NAMES = [...SESSIONS.live.filter((s) => s.family === undefined).map((s) => s.name),
  ...SESSIONS.retired.map((s) => s.name)];
/**
 * A name as a WORD: `worker-ctl.sh` and `worker-fleet` are not sessions. A family member is every prefix followed by a number from the family's `from` on, so the matcher reads the family and not a list.
 * @param text the text to search for session names
 */
const namesIn = (text: string) => [
  ...SESSION_NAMES.filter((n) => new RegExp(String.raw`(?<![\w-])${n}(?![\w-])`).test(text)),
  ...FAMILIES.flatMap(({ prefix, from }) => text.matchAll(new RegExp(String.raw`(?<![\w-])${prefix}(\d+)(?![\w-])`, "g"))
    .filter((m) => Number(m[1]) >= from).map((m) => m[0]).toArray()),
];

test("the name matcher notices a session name, and only as a word (its own positive control)", { skip: SKIP_FIXTURE }, () => {
  assert.deepEqual(namesIn("hand it to `orchestrator`, then worker-4."), ["orchestrator", "worker-4"]);
  assert.deepEqual(namesIn("and worker-40, a family member nobody listed"), ["worker-40"]);
  assert.deepEqual(namesIn("`worker-ctl.sh up`, the worker-fleet package, worker-3, worker-4abc, ceo-ish, preceo"), []);
  assert.ok(SESSION_NAMES.includes("worker-capture") && SESSIONS.retired.every((r) => SESSION_NAMES.includes(r.name)),
    "the roster was read: a live address and every retired name");
  assert.ok(!SESSION_NAMES.includes("worker-<n>") && FAMILIES.length === 1, "the family is matched as a rule");
});

test("the nested-rules list is not empty (the positive control for the two tests below, which a loop over nothing passes)", { skip: SKIP_FIXTURE }, () => {
  assert.ok(NESTED.length > 0, "at least one nested CLAUDE.md is checked");
});

function assertPathNamedInHead(file: string, head: string, path: string) {
  assert.ok(existsSync(`${ROOT}/${path}`), `${path} is a real path`);
  const fromItsDirectory = relative(dirname(file), path);
  assert.ok(head.includes(path) || head.includes(fromItsDirectory),
    `the section's first lines name ${path} (or ${fromItsDirectory}, from the file's own directory)`);
}

for (const { file, heading, governs } of NESTED) {
  test(`${file}: the addition names the paths it governs in its first lines`, { skip: SKIP_FIXTURE }, () => {
    const text = read(file);
    const at = text.search(heading);
    assert.ok(at >= 0, `the section exists in ${file}`);
    const head = text.slice(at).split("\n").slice(0, 4).join("\n");
    for (const path of governs) {
      assertPathNamedInHead(file, head, path);
    }
  });

  test(`${file}: names no session, standing or retired`, { skip: SKIP_FIXTURE }, () => {
    assert.deepEqual(namesIn(read(file)), []);
  });
}
