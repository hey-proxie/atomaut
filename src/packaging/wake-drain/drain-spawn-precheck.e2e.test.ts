// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the only `gh` is a stub first on PATH; nothing imported reaches the real one
/** #3566 (9b): the reads of the declared repositories are in flight together, which only real processes can show (`drain-spawn-precheck.test.ts` holds the rest). */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { rmSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { FIXTURE_DIR, homeProjectDeclaration, spawnClaimability } from "./drain-fixture.ts";

after(() => rmSync(FIXTURE_DIR, { recursive: true, force: true }));

/** The give-up is long so a loaded host cannot trip it; only a reader that reads one by one spends it. */
const STUB_GIVE_UP_MS = 15_000;
const STUB_POLL_MS = 5;
/**
 * No read answers until every declared repository's read has stamped its start, and the first repository's read waits for every other read's end, so a reader that reads one by one can never satisfy that wait and runs out the give-up.
 * The first repository's read finishes last, so a merge in finishing order would name #2301 rather than #2300.
 */
const STUB_GH = `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
const json = args[args.indexOf("--json") + 1];
const send = (value) => process.stdout.write(JSON.stringify(value));
if (args[0] === "issue" && json === "blockedBy") send({ blockedBy: { nodes: [] } });
else if (args[0] === "issue" && json.split(",").includes("body")) send({ body: "## Region\\n\\n\`\`\`\\npackages/agent-org/src/wake.ts\\n\`\`\`\\n" });
else if (args[0] === "pr" && args[1] === "list") {
  const repo = args[args.indexOf("--repo") + 1];
  const giveUp = Date.now() + ${STUB_GIVE_UP_MS};
  const stamp = (what) => appendFileSync(process.env.STUB_LOG, what + " " + repo + " " + Date.now() + "\\n");
  const stamped = (what) => readFileSync(process.env.STUB_LOG, "utf8").split("\\n").filter((line) => line.startsWith(what + " ")).length;
  const until = (what, count, then) => (stamped(what) >= count || Date.now() > giveUp ? then() : setTimeout(until, ${STUB_POLL_MS}, what, count, then));
  const others = Number(process.env.STUB_EXPECT) - 1;
  const slow = repo === process.env.STUB_SLOW;
  const answer = () => {
    stamp("end");
    if (repo === process.env.STUB_REFUSE) { process.stderr.write("gh: HTTP 502\\n"); process.exit(1); }
    send([{ number: slow ? 2300 : 2301, changedFiles: 1, files: [{ path: "packages/agent-org/src/wake.ts" }], body: "" }]);
  };
  stamp("start");
  until("start", others + 1, () => (slow ? until("end", others, answer) : answer()));
} else { process.stderr.write("unexpected gh call: " + args.join(" ")); process.exit(2); }
`;

/**
 * Runs `spawnClaimability()` with its DEFAULT `run` against the stub; returns the verdict, what was said, and the stamped starts and ends.
 * The default `run` is the wake's own `gh`, the only one handed the gate's batch, so the overlap can be seen only through a real `gh` on PATH. The stamps are whole milliseconds, so a start and an end may tie.
 * @param refuse the repository whose read the stub refuses, or `null` for none
 */
function readThroughStubGh(refuse: string | null) {
  const directory = temporaryDirectory("wake-open-prs-");
  const saved = { PATH: process.env.PATH, STUB_LOG: process.env.STUB_LOG, STUB_EXPECT: process.env.STUB_EXPECT, STUB_SLOW: process.env.STUB_SLOW, STUB_REFUSE: process.env.STUB_REFUSE };
  try {
    return readThroughStubGhIn(directory, refuse, saved.PATH);
  } finally {
    restoreEnvironment(saved);
  }
}

function restoreEnvironment(saved: Record<string, string | undefined>): void {
  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

// eslint-disable-next-line unicorn/prefer-default-parameters -- refuse is null, not missing, when no repository is refused, and a default parameter takes only a missing value
function readThroughStubGhIn(directory: string, refuse: string | null, path = "") {
  writeFileSync(join(directory, "gh"), STUB_GH);
  chmodSync(join(directory, "gh"), 0o755);
  const repos = homeProjectDeclaration().code.map(({ repo }) => repo);
  Object.assign(process.env, { PATH: `${directory}:${path}`, STUB_LOG: join(directory, "stamps"), STUB_EXPECT: String(repos.length), STUB_SLOW: repos[0], STUB_REFUSE: refuse ?? "" });
  const said: string[] = [];
  const verdict = spawnClaimability({ warn: (line) => { said.push(line); } })({ causeKey: "engineers/ready-row-unclaimed/2131" });
  const stamps = readFileSync(join(directory, "stamps"), "utf8").trim().split("\n").map((line) => line.split(" "))
    .map(([what, repository, at]) => ({ what, repo: repository, at: Number(at) }));
  return { verdict, said, stamps, repos };
}

test("#3566 (9b): the wake's open-pull-request reads of every declared repository are IN FLIGHT TOGETHER, and the answer is the one read one by one gave", () => {
  const { verdict, stamps, repos } = readThroughStubGh(null);
  assert.ok(repos.length >= 2, "POSITIVE CONTROL: with one repository there is nothing to overlap");
  const starts = stamps.filter((s) => s.what === "start").map((s) => s.at);
  const ends = stamps.filter((s) => s.what === "end").map((s) => s.at);
  assert.equal(starts.length, repos.length, "every declared repository was read, once");
  assert.ok(Math.max(...starts) <= Math.min(...ends), `every read started before any finished (starts ${starts}, ends ${ends})`);
  assert.match(String(verdict), /overlaps #2300, which already touches: packages\/agent-org\/src\/wake\.ts/);
});
