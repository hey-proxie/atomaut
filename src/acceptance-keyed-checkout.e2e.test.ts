// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: productRegionsOf -- the child reads a scratch host.json and productRegionsOf is a pure filter over its lists; no gh call runs
/** A row filed into a second tracker has its pull request land in that repository, and its Acceptance runs in that clone's primary checkout, which carries the change only after the merge. */
/** The end-to-end half of `acceptance-keyed-checkout.test.ts`: the host is read once per process, at import, from the file `ATOMAUT_HOST` names, so each host is a child. */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";

import { DECLARATION, fiveBodies } from "./acceptance-keyed-checkout-bodies.test.support.ts";
import { sandboxGitEnvironment } from "./lib/git-env.ts";

const scratch = mkdtempSync(join(tmpdir(), "keyed-cd-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const HERE = fileURLToPath(new URL(".", import.meta.url));

/**
 * Builds the host (a primary project at a scratch checkout, and `clones.agent-org` at a scratch clone unless `declared` is false), takes the
 * row bodies `bodiesFor` makes of those two paths, and runs `primaryCheckoutCdReason` on each in a child, with the host it reads. `git`
 * (default true) makes the checkout a repository, as a host's primary checkout is; `false` is the case that cannot list the Region.
 * Each variant runs in its own child, because the host is read once per process, at import.
 * The verdicts are read from stdout alone, because git writes its own noise to stderr.
 */
function verdictsUnderHost(bodiesFor: (paths: { checkout: string; clone: string; }) => Record<string, string>, { declared = true, git = true }: { declared?: boolean; git?: boolean; } = {}): { verdicts: Record<string, string | null> | null; status: number | null; stderr: string; } {
  const checkout = mkdtempSync(join(scratch, "checkout-"));
  if (git) assert.equal(spawnSync("git", ["init", "-q", checkout], { env: sandboxGitEnvironment() }).status, 0, "the fixture checkout");
  mkdirSync(join(checkout, ".agent-org"));
  mkdirSync(join(checkout, "roles"));
  writeFileSync(join(checkout, "roles/sessions.json"), JSON.stringify({ live: [{ name: "ceo" }], retired: [] }));
  writeFileSync(join(checkout, ".agent-org/project.json"), JSON.stringify(DECLARATION));
  const clone = mkdtempSync(join(scratch, "agent-org-clone-"));
  const hostFile = join(scratch, `host-${basename(checkout)}.json`);
  writeFileSync(hostFile, JSON.stringify({
    schema: 1, home: "/home/agent", binDir: "/home/agent/.local/bin", primary: "proj",
    projects: [{ id: "proj", checkout }], gh: { workers: "/home/agent/workers", leads: "/home/agent/leads", leadsHeader: [], leadsWorkspaces: [] },
    ...(declared ? { clones: { "agent-org": clone } } : {}),
  }));
  const bodies = bodiesFor({ checkout, clone });
  const script = `import { primaryCheckoutCdReason as r } from "./acceptance-commands/suite-and-checkout-commands.ts";
    import { builtInCheckoutOf } from "./project/built-in-checkout.ts";
    const bodies = ${JSON.stringify(bodies)};
    console.log(JSON.stringify(Object.fromEntries(Object.entries(bodies).map(([name, body]) => [name, r(body, "row-file", { builtInCheckout: builtInCheckoutOf(body) })]))));`;
  const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: HERE, encoding: "utf8", env: sandboxGitEnvironment({ ATOMAUT_HOST: hostFile }),
  });
  const verdicts = run.status === 0 ? JSON.parse(run.stdout.trim().split("\n").pop() ?? "{}") : null;
  return { verdicts, status: run.status, stderr: run.stderr };
}

test("under a host that names the keyed clone, an org row's Acceptance that cds into it is refused, with the clone named", () => {
  let clone = "";
  const { verdicts, status, stderr } = verdictsUnderHost((paths) => { clone = paths.clone; return fiveBodies(paths); });
  assert.equal(status, 0, stderr);
  assert.notEqual(verdicts?.keyedRegion ?? null, null, "the row's own clone is not refused");
  assert.ok((verdicts?.keyedRegion ?? "").includes(`(${clone})`), "the refusal does not name the clone");
  assert.match(verdicts?.keyedRegion ?? "", /the clone of the repository this row is built in/);
});

test("a git that cannot list the Region is an error, not `cannot tell`: a checkout that is not a repository does not pass the row", () => {
  const { status, verdicts } = verdictsUnderHost(fiveBodies, { git: false });
  assert.notEqual(status, 0, "the keyed row passed unchecked because the Region could not be read");
  assert.equal(verdicts, null);
});
