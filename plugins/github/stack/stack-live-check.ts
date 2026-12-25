/** Names no GitHub CLI command and spawns nothing: the `gh` it runs is handed in. */
import type { AsyncGh } from "../index.types.ts";
import { sweepRetargetsAsync } from "./stack-retarget.ts";

export type LiveCheckNames = Readonly<{ scratch: string; base: string; stacked: string }>;

const firstLine = (err: unknown): string => String((err as Error)?.message ?? err).split("\n")[0];

/**
 * Runs the live check in `repo` as `runId`'s branches. Returns true only when the chain held and every branch and pull request was removed. Says each step, and
 * says the first thing that failed.
 *
 * @param input the arguments of the check
 * @param input.repo the repository the check runs in
 * @param input.runId the run's id, which names its branches
 * @param input.gh the async gh the check runs through
 * @param input.log where each step is said
 */
export async function runLiveCheck({ repo, runId, gh, log }: { repo: string; runId: string; gh: AsyncGh; log: (line: string) => void }): Promise<boolean> {
  const names = liveCheckNames(runId);
  const branches: string[] = [];
  const pulls: string[] = [];
  const held = await chainSaid({ repo, names, gh, log, branches, pulls });
  const clean = await cleanUp({ repo, branches, pulls, gh, log });
  log(clean ? `cleaned up ${branches.length} branches and ${pulls.length} pull requests` : "FAIL: cleanup was incomplete; see the lines above");
  return held && clean;
}

/** Runs the chain (see `chain`, which `step` is handed to) and says how it ended: PASS, FAIL, or the first thing that failed. Returns whether it held; a chain that threw did not. */
async function chainSaid(step: Parameters<typeof chain>[0]): Promise<boolean> {
  try {
    return await chainVerdict(step);
  } catch (err) {
    step.log(`FAIL: ${firstLine(err)}`);
    return false;
  }
}

/** Runs the chain `step` describes, says PASS when it held and FAIL when it did not, and returns whether it held. */
async function chainVerdict(step: Parameters<typeof chain>[0]): Promise<boolean> {
  const held = await chain(step);
  step.log(held ? "PASS: the stacked pull request's base is the scratch branch after its base merged, and its head did not move" : "FAIL: the retarget did not leave the stacked pull request on the scratch branch with its head unmoved");
  return held;
}

/**
 * Removes what the run opened: closes any pull request still open, and deletes each branch (a branch GitHub already deleted is not an error). Returns whether
 * every removal worked; one that did not is said, and makes the check fail, so nothing is left behind unseen.
 *
 * @param input the arguments of the cleanup
 * @param input.repo the repository the branches are in
 * @param input.branches the branches the run opened
 * @param input.pulls the addresses of the pull requests the run opened
 * @param input.gh the async gh the cleanup runs through
 * @param input.log where each failed removal is said
 */
async function cleanUp({ repo, branches, pulls, gh, log }: { repo: string; branches: string[]; pulls: string[]; gh: AsyncGh; log: (line: string) => void }): Promise<boolean> {
  let clean = await closePulls({ pulls, gh, log });
  for (const branch of branches) {
    const deleted = await deleteBranch({ repo, branch, gh, log });
    if (!deleted) clean = false;
  }
  return clean;
}

async function closePulls({ pulls, gh, log }: { pulls: string[]; gh: AsyncGh; log: (line: string) => void }): Promise<boolean> {
  let clean = true;
  for (const url of pulls) {
    const closed = await closePullOrSay({ url, gh, log });
    if (!closed) clean = false;
  }
  return clean;
}

async function closePullOrSay({ url, gh, log }: { url: string; gh: AsyncGh; log: (line: string) => void }): Promise<boolean> {
  try {
    await closeOpenPull({ url, gh });
    return true;
  } catch (err) {
    log(`cleanup: could not close ${url}: ${firstLine(err)}`);
    return false;
  }
}

async function closeOpenPull({ url, gh }: { url: string; gh: AsyncGh }): Promise<void> {
  if ((await viewOf(url, gh)).state === "OPEN") await gh(["pr", "close", url]);
}

async function deleteBranch({ repo, branch, gh, log }: { repo: string; branch: string; gh: AsyncGh; log: (line: string) => void }): Promise<boolean> {
  try {
    await gh(["api", "-X", "DELETE", `repos/${repo}/git/refs/heads/${branch}`]);
    return true;
  } catch (err) {
    if (!/HTTP 404|Reference does not exist|Not Found/.test(String((err as Error)?.message ?? err))) {
      log(`cleanup: could not delete ${branch}: ${firstLine(err)}`);
      return false;
    }
    return true;
  }
}

/**
 * A pull request's state and branches as GitHub gives them.
 *
 * @param url the address of the pull request
 * @param gh the async gh the read runs through
 */
async function viewOf(url: string, gh: AsyncGh): Promise<{ state: string; base: string; head: string; headOid: string }> {
  const answer = JSON.parse(await gh(["pr", "view", url, "--json", "state,baseRefName,headRefName,headRefOid"]));
  return { state: String(answer.state), base: String(answer.baseRefName), head: String(answer.headRefName), headOid: String(answer.headRefOid) };
}

/**
 * The chain itself: the scratch branch, A on it, B stacked on A, A merged, the sweep, and B's base and head read back. Returns whether every fact held. The
 * branches and pull requests it opens are recorded in `branches` and `pulls` as it opens them, for the caller's cleanup. A scratch branch stands in for the default branch, which is never touched.
 *
 * @param input the arguments of the chain
 * @param input.repo the repository the chain runs in
 * @param input.names the names of the scratch, base and stacked branches
 * @param input.gh the async gh the chain runs through
 * @param input.log where each step is said
 * @param input.branches the branches opened so far
 * @param input.pulls the pull requests opened so far
 */
async function chain({ repo, names, gh, log, branches, pulls }: { repo: string; names: LiveCheckNames; gh: AsyncGh; log: (line: string) => void; branches: string[]; pulls: string[] }): Promise<boolean> {
  const defaultBranch = (await gh(["api", `repos/${repo}`, "--jq", ".default_branch"])).trim();
  const mainSha = await shaOf(repo, defaultBranch, gh);
  const baseUrl = await openBase({ repo, names, mainSha, gh, branches, pulls });
  const stackedUrl = await openStacked({ repo, names, gh, branches, pulls });
  log(`opened ${baseUrl} (base ${names.scratch}) and ${stackedUrl} (base ${names.base})`);
  await mergeBase({ repo, names, baseUrl, gh, log });
  return await retargetHeld({ repo, names, stackedUrl, gh, log });
}

async function openBase({ repo, names, mainSha, gh, branches, pulls }: { repo: string; names: LiveCheckNames; mainSha: string; gh: AsyncGh; branches: string[]; pulls: string[] }): Promise<string> {
  branches.push(names.scratch);
  await createBranch({ repo, branch: names.scratch, sha: mainSha, gh });
  branches.push(names.base);
  await createBranch({ repo, branch: names.base, sha: mainSha, gh });
  await commitTo(repo, names.base, gh);
  const baseUrl = await openPull({ repo, base: names.scratch, head: names.base, gh });
  pulls.push(baseUrl);
  return baseUrl;
}

async function openStacked({ repo, names, gh, branches, pulls }: { repo: string; names: LiveCheckNames; gh: AsyncGh; branches: string[]; pulls: string[] }): Promise<string> {
  branches.push(names.stacked);
  await createBranch({ repo, branch: names.stacked, sha: await shaOf(repo, names.base, gh), gh });
  await commitTo(repo, names.stacked, gh);
  const stackedUrl = await openPull({ repo, base: names.base, head: names.stacked, gh });
  pulls.push(stackedUrl);
  return stackedUrl;
}

async function mergeBase({ repo, names, baseUrl, gh, log }: { repo: string; names: LiveCheckNames; baseUrl: string; gh: AsyncGh; log: (line: string) => void }): Promise<void> {
  await gh(["pr", "merge", baseUrl, "--repo", repo, "--merge"]);
  if ((await viewOf(baseUrl, gh)).state !== "MERGED") throw new Error(`${baseUrl} did not merge`);
  await requireBranchKept({ repo, branch: names.base, mergedUrl: baseUrl, gh });
  log(`merged ${baseUrl}; its branch ${names.base} is kept`);
}

async function retargetHeld({ repo, names, stackedUrl, gh, log }: { repo: string; names: LiveCheckNames; stackedUrl: string; gh: AsyncGh; log: (line: string) => void }): Promise<boolean> {
  const before = await viewOf(stackedUrl, gh);
  if (before.base !== names.base) throw new Error(`${stackedUrl} starts on ${before.base}, not on ${names.base}`);
  const notes = await sweepRetargetsAsync({ urls: [stackedUrl], previous: {}, stacked: new Set([names.base]), defaults: new Map([[repo, names.scratch]]), log }, gh);
  const after = await viewOf(stackedUrl, gh);
  log(`${stackedUrl}: base ${before.base} -> ${after.base}; head ${before.headOid.slice(0, 7)} -> ${after.headOid.slice(0, 7)}`);
  const noteSaid = Object.keys(notes).length > 0;
  if (noteSaid) log(`the sweep said something for ${stackedUrl}: ${Object.values(notes).join("; ")}`);
  return after.base === names.scratch && !noteSaid && after.headOid === before.headOid;
}

/** The stale-base case needs A's branch to survive its merge. A repository that deletes merged branches cannot show it, so this THROWS, which says so and does not pass over it, when `branch` of `repo` is gone, as `gh` reads it, after `mergedUrl` merged. */
async function requireBranchKept({ repo, branch, mergedUrl, gh }: { repo: string; branch: string; mergedUrl: string; gh: AsyncGh }): Promise<void> {
  try {
    await shaOf(repo, branch, gh);
  } catch {
    throw new Error(`${branch} was deleted when ${mergedUrl} merged: the repository deletes merged branches, so the stale base does not occur here`);
  }
}

/**
 * The commit a branch of `repo` points at. Throws when GitHub has no such branch, which is how a deleted branch shows.
 *
 * @param repo the repository the branch is in
 * @param branch the branch to read
 * @param gh the async gh the read runs through
 */
async function shaOf(repo: string, branch: string, gh: AsyncGh): Promise<string> {
  return (await gh(["api", `repos/${repo}/git/ref/heads/${branch}`, "--jq", ".object.sha"])).trim();
}

/**
 * Opens a branch of `repo` at `sha`. The name is recorded by the caller first, so a create that half-succeeds is still cleaned up.
 *
 * @param input the arguments of the create
 * @param input.repo the repository the branch is opened in
 * @param input.branch the name of the branch to open
 * @param input.sha the commit the branch starts at
 * @param input.gh the async gh the create runs through
 */
async function createBranch({ repo, branch, sha, gh }: { repo: string; branch: string; sha: string; gh: AsyncGh }): Promise<void> {
  await gh(["api", "-X", "POST", `repos/${repo}/git/refs`, "-f", `ref=refs/heads/${branch}`, "-f", `sha=${sha}`]);
}

/**
 * Adds one file to `branch`, as one commit on it.
 *
 * @param repo the repository the commit is made in
 * @param branch the branch the commit is made on
 * @param gh the async gh the commit runs through
 */
async function commitTo(repo: string, branch: string, gh: AsyncGh): Promise<void> {
  const content = Buffer.from(`live check of the stacked retarget: ${branch}\n`).toString("base64");
  await gh(["api", "-X", "PUT", `repos/${repo}/contents/${branch}.txt`, "-f", `message=live check commit on ${branch}`, "-f", `content=${content}`, "-f", `branch=${branch}`]);
}

/**
 * Opens a pull request of `head` into `base` in `repo`, and returns its address.
 *
 * @param input the arguments of the pull request
 * @param input.repo the repository the pull request is opened in
 * @param input.base the branch the pull request merges into
 * @param input.head the branch the pull request comes from
 * @param input.gh the async gh the create runs through
 */
async function openPull({ repo, base, head, gh }: { repo: string; base: string; head: string; gh: AsyncGh }): Promise<string> {
  return (await gh(["pr", "create", "--repo", repo, "--base", base, "--head", head, "--title", `live check: ${head}`, "--body", "Live check of the stacked retarget. Closed by the check; not for merge."])).trim().split("\n").pop() ?? "";
}

/**
 * The three branches a run makes, under one prefix, so nothing else is left behind by a run that stops halfway. PURE.
 *
 * @param runId the run's id, which the branch names are built from
 */
export function liveCheckNames(runId: string): LiveCheckNames {
  const root = `agent-org-live-check/${runId}`;
  return { scratch: `${root}/scratch`, base: `${root}/base`, stacked: `${root}/stacked` };
}
