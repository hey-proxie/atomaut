// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `herdr` here is an injected seam or a stand-in in this process, the claim is a fake, and the memory reading is a fixture; nothing imported reaches the real `gh`, `herdr` or `/proc/meminfo`
/**
 * Every test hands the gate a fixture reading, so a host short of memory cannot turn one of them red.
 * The floor test reads the cap from the M1 module, so raising the cap past the floor turns it red.
 * An instance is taken as about 200 MB, the size of a claude process in the process table.
 * The reviewer test injects the dependency link, since a real checkout's link refuses a tree with no dependencies and this test has no disk.
 * A live reviewer adds no process, so the memory hold applies only to a new one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import {
  holdForMemory, parseMemAvailableKb, readMemAvailable, spawnMemoryGate, SPAWN_MEMORY_FLOOR_KB, MEMINFO_PATH, MEMINFO_ENV,
} from "./spawn-memory-floor.ts";
import type { ClaimOrder } from "./spawn-memory-floor.types.ts";
import { DEFAULT_MEMORY_MAX } from "@hey-proxie/toolchain/lib/test-memory-cap";
import { deliver } from "../wake/fyi-queue.ts";
import { INSIDE } from "../review/review-trust.ts";
import { startedPanes } from "../packaging/started-programs/started-pane.ts";
import { answeringPrograms } from "../lib/stand-ins/stand-in-programs.test.support.ts";
import type { StandIn } from "../lib/stand-ins/stand-in-programs.test.support.types.ts";
import { asProgram, inProcess } from "../lib/stand-ins/in-process-command.test.support.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { main } from "../wake.ts";
import { pathToFileURL } from "node:url";
import { hostFileWithoutStateDirectory } from "../lib/stand-ins/undeclared-host-fixture.ts";

const KB_PER_MB = 1024;
const KB_PER_GB = 1024 * 1024;
/** ceo's reading during the runaway: the value to stay above, never a floor to copy. */
const RUNAWAY_KB = 351 * KB_PER_MB;
/** The idle host when the row was filed (`MemAvailable: 23830268 kB`). */
const IDLE_HOST_KB = 23_830_268;
const FLOOR_KB = SPAWN_MEMORY_FLOOR_KB;
const WAKE_ENTRY = fileURLToPath(new URL("../commands/wake-cli.ts", import.meta.url));

/**
 * The text `/proc/meminfo` carries around the one line that matters, as the kernel prints it.
 *
 * @param availableKb the MemAvailable reading, in kB
 */
const meminfo = (availableKb: number) =>
  `MemTotal:       31594708 kB\nMemFree:          412000 kB\nMemAvailable:   ${availableKb} kB\nBuffers:          10240 kB\n`;

const agents = (spec: Record<string, string>) => Object.entries(spec).map(([label, status]) => ({ label, status }));
const ROW_ORDER = {
  session: "engineers", cause: "ready-row-unclaimed", causeKey: "engineers/ready-row-unclaimed/2131",
  prompt: "Ready row #2131 is unclaimed.",
};
const reviewOrder = () => ({
  session: "reviewer-2398", cause: "draft-awaiting-verdict", causeKey: "reviewer-2398/draft-awaiting-verdict/pr-2398/abc12345",
  prompt: "Draft #2398 is green with no verdict at its head.", trust: INSIDE,
});

/** A `herdr` that records every call and answers `workspace create` as the live org does. */
function recordingHerdr() {
  const calls: string[] = [];
  const pane = startedPanes();
  const run = (arguments_: string[]) => {
    calls.push(arguments_.join(" "));
    const answered = pane(arguments_);
    if (answered !== null) return answered;
    return arguments_.join(" ").includes("workspace create")
      ? JSON.stringify({ result: { root_pane: { pane_id: "wB:p1" }, workspace: { workspace_id: "wB" } } }) : "{}";
  };
  return { calls, run };
}

/**
 * A claim that records that it was asked and lands, so "no claim was made" is an assertion about a call and not an absence.
 * The claimer's declared shape carries facts this test does not need, so the seam is cast.
 */
function recordingClaimer() {
  const asked: string[] = [];
  const claimer = {
    claim: (order: ClaimOrder, role: string) => {
      asked.push(`${order.causeKey} -> ${role}`);
      return { row: 2131, worktree: "/wt/wt-2131", branch: "agent/x-2131", session: role };
    },
    release: () => "",
  };
  return { asked, claimer: claimer as never };
}

test("#2508 (1): a reading AT or ABOVE the floor is no hold; one below it is a sentence naming the reading, the floor "
  + "and MemAvailable's source", () => {
  assert.equal(holdForMemory({ availableKb: FLOOR_KB, floorKb: FLOOR_KB }), null, "at the floor is not below it");
  assert.equal(holdForMemory({ availableKb: FLOOR_KB + 1, floorKb: FLOOR_KB }), null);
  assert.equal(holdForMemory({ availableKb: IDLE_HOST_KB, floorKb: FLOOR_KB }), null);

  const held = holdForMemory({ availableKb: FLOOR_KB - 1, floorKb: FLOOR_KB });
  assert.ok(held !== null, "one kB under the floor is a hold -- otherwise the assertions below judge nothing");
  assert.match(held, /MemAvailable/);
  assert.ok(held.includes(`${FLOOR_KB - 1} kB`), `the reading is named exactly: ${held}`);
  assert.ok(held.includes(`${FLOOR_KB} kB`), `the floor is named exactly: ${held}`);
  assert.ok(held.includes(MEMINFO_PATH), `and where the reading came from: ${held}`);
  assert.match(held, /CHOSEN/, "and it says the floor is chosen, not measured");
});

test("#2508 (1b): MemAvailable is parsed from the line, not from MemFree -- and a text without one is null, not zero", () => {
  assert.equal(parseMemAvailableKb(meminfo(351 * KB_PER_MB)), 351 * KB_PER_MB, "MemFree (412000) is a different line");
  assert.equal(parseMemAvailableKb("MemTotal: 1 kB\nMemFree: 2 kB\n"), null);
  assert.equal(parseMemAvailableKb("MemAvailable: lots\n"), null, "a non-number is not a reading");
  assert.equal(parseMemAvailableKb(""), null);
});

test("#2508 (2): the floor sits above the runaway's reading, well below the idle host, and not below M1's cap plus one instance", () => {
  assert.ok(RUNAWAY_KB < FLOOR_KB, "a reading during the runaway is held");
  assert.ok(holdForMemory({ availableKb: RUNAWAY_KB, floorKb: FLOOR_KB } ) !== null);
  assert.ok(FLOOR_KB < IDLE_HOST_KB / 2, "well below the idle host, so an ordinary tick is never held");
  const cap = /^(\d+)G$/.exec(DEFAULT_MEMORY_MAX);
  assert.ok(cap !== null, `the cap is stated in whole G: ${DEFAULT_MEMORY_MAX}`);
  const INSTANCE_KB = 200 * KB_PER_MB;
  assert.ok(FLOOR_KB >= Number(cap[1]) * KB_PER_GB + INSTANCE_KB,
    "a spawn that then starts a capped run must not begin with the cap already out of reach");
});

test("#2508 (3a): BELOW the floor the order is refused `no spawn:` naming MemAvailable, the floor and the reading -- and "
  + "NO pane is opened, NO claim is asked, NO precheck is run", () => {
  const herdr = recordingHerdr();
  const claimer = recordingClaimer();
  const asked: string[] = [];
  const out = deliver([ROW_ORDER], { agents: agents({}), roster: [] }, {
    run: herdr.run, claimer: claimer.claimer, claimable: (o) => { asked.push(o.causeKey); return null; },
    memory: spawnMemoryGate({ read: () => meminfo(RUNAWAY_KB), warn: () => assert.fail("a readable file warns of nothing") }),
  });

  assert.deepEqual(out.sent, [], "nothing was delivered");
  assert.equal(out.refused.length, 1);
  assert.match(out.refused[0], /no spawn: held for memory: the host's MemAvailable is 351 MB \(359424 kB, from \/proc\/meminfo\)/);
  assert.ok(out.refused[0].includes(`${FLOOR_KB} kB`), out.refused[0]);
  assert.deepEqual(herdr.calls, [], "herdr was not called at all: no workspace, no agent start, no prompt");
  assert.deepEqual(claimer.asked, [], "the claim was not made");
  assert.deepEqual(asked, [], "and the claim's PRECHECK was not run either, since the answer is known before it");
});

test("#2508 (3b): AT the floor the order spawns exactly as it did -- a pane, a claim, and the order delivered", () => {
  const herdr = recordingHerdr();
  const claimer = recordingClaimer();
  const recorded: string[] = [];
  const out = deliver([ROW_ORDER], { agents: agents({}), roster: [] }, {
    run: herdr.run, claimer: claimer.claimer, record: (k) => { recorded.push(k); },
    memory: spawnMemoryGate({ read: () => meminfo(FLOOR_KB) }),
  });

  assert.deepEqual(out.refused, []);
  assert.match(out.sent[0], /^worker-2131 <- engineers\/ready-row-unclaimed\/2131 \(STARTED /);
  assert.equal(claimer.asked.length, 1, "the claim was made");
  assert.ok(herdr.calls.some((s) => s.includes("workspace create")), "and a pane opened");
  assert.deepEqual(recorded, ["engineers/ready-row-unclaimed/2131"]);
});

test("#2508 (3c): a `deliver` given NO gate spawns as it did before -- the seam's absence is not a hold", () => {
  const herdr = recordingHerdr();
  const out = deliver([ROW_ORDER], { agents: agents({}), roster: [] }, { run: herdr.run, claimer: recordingClaimer().claimer });
  assert.match(out.sent[0] ?? "", /STARTED/, `${out.refused.join(" | ")}`);
});

test("#2508 (4): an unreadable /proc/meminfo spawns as today AND says the reading was unavailable -- and the two faults "
  + "(no file, no line) are told apart", () => {
  const warned: string[] = [];
  const herdr = recordingHerdr();
  const out = deliver([ROW_ORDER], { agents: agents({}), roster: [] }, {
    run: herdr.run, claimer: recordingClaimer().claimer,
    memory: spawnMemoryGate({ read: () => { throw new Error("ENOENT: no such file or directory, open '/proc/meminfo'\nat x"); },
      warn: (line) => { warned.push(line); } }),
  });
  assert.match(out.sent[0] ?? "", /STARTED/, "no reading is not a hold");
  assert.equal(warned.length, 1);
  assert.match(warned[0], /memory reading unavailable/);
  assert.match(warned[0], /ENOENT/);
  assert.doesNotMatch(warned[0], /\n.|at x/, "one line: the first line of the error only");
  assert.match(warned[0], /NOT the same as memory being fine|not\s+the same as memory being fine/);

  const noLine = readMemAvailable({ read: () => "MemTotal: 1 kB\n" });
  assert.ok("unavailable" in noLine && /no MemAvailable line/.test(noLine.unavailable), JSON.stringify(noLine));
  const noFile = readMemAvailable({ read: () => { throw new Error("ENOENT"); } });
  assert.ok("unavailable" in noFile && /could not be read/.test(noFile.unavailable), JSON.stringify(noFile));
});

test("#2508 (5): a held order is NOT consumed -- tick one is below the floor and writes nothing, tick two is above it and "
  + "spawns once", () => {
  let reading = RUNAWAY_KB;
  const memory = spawnMemoryGate({ read: () => meminfo(reading) });
  const herdr = recordingHerdr();
  const claimer = recordingClaimer();
  const recorded: string[] = [];
  const dependencies = { run: herdr.run, claimer: claimer.claimer, memory, record: (k: string) => { recorded.push(k); } };

  const first = deliver([ROW_ORDER], { agents: agents({}), roster: [] }, dependencies);
  assert.equal(first.refused.length, 1, "tick one refuses the order by name");
  assert.deepEqual(recorded, [], "and writes NOTHING to the ledger, which is what lets tick two see it again");
  assert.equal(claimer.asked.length, 0);

  reading = IDLE_HOST_KB;
  const second = deliver([ROW_ORDER], { agents: agents({}), roster: [] }, dependencies);
  assert.deepEqual(second.refused, []);
  assert.equal(second.sent.length, 1, "tick two spawns");
  assert.equal(claimer.asked.length, 1, "exactly once");
  assert.deepEqual(recorded, [ROW_ORDER.causeKey]);
  assert.equal(herdr.calls.filter((s) => s.includes("workspace create")).length, 1, "and one pane");
});

test("#2508 (reviewer): a NEW `reviewer-<n>` is held below the floor BEFORE its checkout or pane; a LIVE one is not asked", () => {
  const herdr = recordingHerdr();
  const git: string[] = [];
  const checkout = { git: (_c: string, a: string[]) => { git.push(a.join(" ")); return ""; }, link: () => null,
    exists: () => true, root: "/reviews-root", repoRoot: "/primary" };
  const memory = spawnMemoryGate({ read: () => meminfo(RUNAWAY_KB) });

  const held = deliver([reviewOrder()], { agents: agents({ ceo: "working" }), roster: [] }, { run: herdr.run, checkout, memory });
  assert.deepEqual(held.sent, []);
  assert.match(held.refused[0], /no spawn: held for memory: the host's MemAvailable is 351 MB/);
  assert.deepEqual(herdr.calls, [], "no pane");
  assert.deepEqual(git, [], "and no fetch or worktree: the checkout is the first thing a reviewer would have cost");

  const live = deliver([reviewOrder()], { agents: agents({ "reviewer-2398": "idle" }), roster: [] }, { run: herdr.run, checkout: { ...checkout,
    git: (_c: string, a: string[]) => (a.join(" ").includes("rev-parse") ? `${"a".repeat(40)}\n` : "") }, memory });
  assert.deepEqual(live.refused, [], live.refused.join(" | "));
  assert.equal(live.sent.length, 1);
});

async function assertHeldBelowFloor(directory: string) {
  const low = await tick(directory, meminfo(RUNAWAY_KB));
  assert.match(low.ran.stderr, /UNDELIVERED engineers\/ready-row-unclaimed\/2131: .*no spawn: held for memory: the host's MemAvailable is 351 MB/, low.ran.stderr);
  assert.doesNotMatch(low.calls, /workspace create/, "no pane was opened");
  const ledgerPath = join(directory, "wake-ledger");
  const ledgerHoldsOrder = existsSync(ledgerPath) && /ready-row-unclaimed/.test(readFileSync(ledgerPath, "utf8"));
  assert.equal(ledgerHoldsOrder, false,
    "and the ledger holds nothing of the order, so the next tick offers it again");
}

async function assertWarnsWhenReadingBlind(directory: string) {
  const none = await tick(directory, null);
  assert.match(none.ran.stderr, /memory reading unavailable/, none.ran.stderr);
  assert.doesNotMatch(none.ran.stderr, /held for memory/, "unreadable is not a hold");
  assert.match(none.ran.stderr, /no spawn: git fetch origin failed/, "the spawner went on to the claim, as before");
}

const HERDR_ANSWERS: [string, string][] = [["workspace list", '{"result":{"workspaces":[]}}'],
  ["workspace create", '{"result":{"root_pane":{"pane_id":"wB:p1"},"workspace":{"workspace_id":"wB"}}}']];

/** A `herdr` that logs each call in `calls`, and a `gh` and a `git` that fail: the stub host has no repository, so a spawn is refused at the claim's own git fetch, past the memory gate. */
const stubHost = (calls: string[]): StandIn => ({ file, args }) => {
  if (file === "gh" || file === "git") return { status: 1 };
  if (file !== "herdr") return undefined;
  calls.push(args.join(" "));
  return { stdout: HERDR_ANSWERS.find(([asked]) => args.join(" ").includes(asked))?.[1] ?? "" };
};

/**
 * Run the `wake.ts` entry here with one order on its input and those programs; returns what the tick said and what herdr saw.
 * `A11Y_HOST_LOAD=0` switches off the load refusal, so the spawn is not refused for the load of the machine this runs on.
 *
 * @param directory the scratch directory the ledger and the worktrees live in
 * @param meminfoText the meminfo text to read, or null for a file that does not exist
 */
async function tick(directory: string, meminfoText: string | null) {
  const calls: string[] = [];
  if (meminfoText !== null) writeFileSync(join(directory, "meminfo"), meminfoText);
  const environment = { HOME: directory, ATOMAUT_HOST: hostFileWithoutStateDirectory(), A11Y_HOST_LOAD: "0", [MEMINFO_ENV]: join(directory, meminfoText === null ? "no-such-meminfo" : "meminfo") };
  const argv = [`--ledger=${join(directory, "wake-ledger")}`, `--worktrees-dir=${join(directory, "wts")}`];
  const entry = asProgram(pathToFileURL(WAKE_ENTRY), argv, () => main(() => `${JSON.stringify(ROW_ORDER)}\n`));
  const ran = await answeringPrograms(stubHost(calls), () => inProcess(entry, environment));
  return { ran, calls: calls.join("\n") };
}

test("#2508 THE WAKE ENTRY: below the floor the tick log says `UNDELIVERED ... held for memory` and herdr is never asked to "
  + "create a workspace; with the reading unavailable it warns and goes on to the claim", async () => {
  await assertHeldBelowFloor(temporaryDirectory("wake-mem-held-"));
  await assertWarnsWhenReadingBlind(temporaryDirectory("wake-mem-blind-"));
});
