// @ts-check
/**
 * It changes nothing on GitHub itself: the reviewer posts. Only the code host and the reviewer are built, since the tracker's key is not read for a command run from a shell with no Keychain.
 * The state is read before `reviewOnDemand` judges it, since the code host answers a promise (contract 2.0) and only this command waits for it.
 */
import { herdrRun } from "../agents/herdr-agents.ts";
import { refuseUnknownFlags } from "../lib/cli-flags.ts";
import { activatePlugins, realPluginDependencies } from "../plugins/active.ts";
import { reviewingBeforeActivation } from "../plugins/handed-to-plugins/reviewing-helpers.ts";
import type { Catalog } from "../plugins/manifest.types.ts";
import { defaultCatalog } from "../plugins/registry.ts";
import { privateBase } from "../test-host/private-temporary.ts";
import { memoryPlaceOf } from "./memory-folder/place.ts";
import type { Providers } from "./providers/providers.types.ts";
import type { HeldGiven, OnDemandGiven, PostedReviewGiven, ReviewActivationSeams, ReviewAnswer, ReviewCommandArguments, ReviewerChoice, StartGiven } from "./review-command.types.ts";
import { enableReviewerCommand } from "./reviewer-port/concern-states.ts";
import { gateReviewJudge } from "./reviewer-port/gate-modules.ts";
import type { ReviewerMemory } from "./reviewer-port/reviewer-memory-file.types.ts";
import { isReviewPostedAt, readReviewerMemory, reviewerMemoryPath, reviewWordAt, writeReviewerMemory } from "./reviewer-port/reviewer-port.ts";
import { realOriginRun, warmOrigins } from "./reviewer-port/reviewer-port/clone-repositories.ts";
import { startedWords } from "./reviewer-port/started-words.ts";
import { paneScoper } from "./run-scope/cap-pane.ts";
import { readTicketSettings } from "./settings/host-file-reading.ts";
import type { TicketSettings } from "./settings/index.types.ts";
import { claimantOf } from "./settings/instance-identity.ts";

/** A pull request's address as GitHub prints it: `https://github.com/<owner>/<repo>/pull/<number>`. */
const PULL_URL = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/;

export async function reviewFromShell(): Promise<number> {
  refuseUnknownFlags(["--head"], { entry: new URL("../commands/ticket-mode/review-cli.ts", import.meta.url).href, command: "atomaut ticket:review <pull request url> [--head <sha>]" });
  const { url, head } = readReviewArguments(process.argv.slice(2));
  const { code, out } = await reviewFromSettings({ url, head });
  (code === 0 ? process.stdout : process.stderr).write(`${out}\n`);
  return code;
}

function readReviewArguments(commandArguments: string[]): ReviewCommandArguments {
  const flag = commandArguments.indexOf("--head");
  const head = flag === -1 ? undefined : commandArguments[flag + 1];
  const url = commandArguments.find((argument, i) => !argument.startsWith("--") && (flag === -1 || i !== flag + 1)) ?? "";
  return { url, head };
}

async function reviewFromSettings({ url, head }: ReviewCommandArguments): Promise<ReviewAnswer> {
  const settings = readTicketSettings();
  const path = reviewerMemoryPath(settings.stateDir);
  const { memory } = readReviewerMemory(path);
  const active = await activateForReview(settings, memory);
  const chosen = await reviewerToStart(active, settings.providers, defaultCatalog());
  if ("refusal" in chosen) return { code: 1, out: chosen.refusal };
  const read = PULL_URL.test(url) ? await active.codeHost().readReviewState(url) : null;
  return reviewOnDemand({ url, head, port: chosen.reviewer, readState: () => read, started: memory.started, record: recordStartTo(path, memory) });
}

/**
 * The code host and the reviewer, activated for one `ticket:review`: the reviewer it starts gets the `TMPDIR` and the memory folder (HEY-487) a board's does.
 * @param settings the board's settings
 * @param memory the pool's memory of its reviewers
 * @param seams what activates the plugins and what the memory place is read through, both the machine's unless a test gives others
 * @param seams.activate activates the plugins
 * @param seams.memoryHost what the memory place is read through
 * @param seams.runScopes what a reviewer's pane is scoped through
 * @param seams.herdrCall how herdr is asked for that pane's shell
 * @param seams.originRun how each clone is asked for its origin, which the reviewer finds a pull request's clone by (HEY-706): this command is a process of its own, with none kept yet
 */
export async function activateForReview(settings: TicketSettings, memory: ReviewerMemory, { activate = activatePlugins, memoryHost, runScopes, herdrCall, originRun = realOriginRun }: ReviewActivationSeams = {}) {
  await warmOrigins(settings.clones, originRun);
  const memoryFolders = memoryPlaceOf({ stateDir: settings.stateDir, say: (line) => process.stderr.write(`${line}\n`), seams: memoryHost?.place });
  const scopePane = paneScoper({ herdrSession: settings.herdrSession, runScopes, herdrCall });
  const { reviewing, activated } = reviewingBeforeActivation({ session: settings.herdrSession, run: (a) => herdrRun(a, 30_000), clones: settings.clones, instance: claimantOf(settings), heads: memory.heads, seen: memory.seen, scopePane, tmpBase: privateBase(), memoryFolders });
  const active = await activate(settings.providers, defaultCatalog(), { deps: realPluginDependencies({ env: process.env, stateDir: settings.stateDir, pick: settings.pick, clones: settings.clones, review: gateReviewJudge, reviewing }), blocks: ["codeHost", "reviewer"] });
  activated(active);
  return active;
}

function recordStartTo(path: string, memory: ReviewerMemory): OnDemandGiven["record"] {
  return (label, key, { head: at, unclaimed, look }) => {
    const latest = readReviewerMemory(path).memory;
    latest.started.add(key);
    latest.heads.set(label, at);
    latest.looks.set(key, look);
    if (unclaimed !== undefined) latest.unclaimed.set(key, unclaimed);
    for (const [instance, seenAt] of memory.seen) latest.seen.set(instance, Math.max(seenAt, latest.seen.get(instance) ?? seenAt));
    writeReviewerMemory(path, latest);
  };
}

/**
 * The reviewer `ticket:review` starts, loaded, or the refusal that starts none: this machine has no reviewer plugin enabled (the refusal names the command that enables or installs one),
 * or the reviewer cannot start on this host (the gate does not load). A machine with `none`, or a disabled reviewer, starts nothing here, as the board starts nothing.
 * @param active the plugins activated on this machine
 * @param providers the machine's providers
 * @param catalog the plugin catalog
 */
export async function reviewerToStart(active: Pick<Awaited<ReturnType<typeof activatePlugins>>, "reviewer">, providers: Providers, catalog: Catalog): Promise<ReviewerChoice> {
  const reviewer = active.reviewer();
  if (reviewer === null) return { refusal: `ticket:review: this machine has no reviewer, so none is started: run \`${enableReviewerCommand(providers, catalog)}\`` };
  await reviewer.load();
  const why = reviewer.refusal();
  return why === null ? { reviewer } : { refusal: `ticket:review: the reviewer does not load on this host: ${why}` };
}

/**
 * Start the reviewer for `url` at `head`, or say why not. `head` is the pull request's current head when it is not given. A reviewer is started only for
 * a head with no reviewer and no posted review; a start is passed to `record`, so the pool reads it. PURE but for `port`, `readState`, `record`,
 * which a test injects. A start is recorded in the pool's memory file, so the pool does not start a second reviewer for the head this one started.
 * Its look is what the start was made against, so the pool re-reviews the head when the body, or a reply after that time, answers a block. It is started with no brief, so the decisions it was told are unknown, and the head is not re-reviewed for them.
 * @param given what the review is started for
 * @param given.url the pull request's address
 * @param given.head the head to review, when not the current one
 * @param given.port the reviewer to start
 * @param given.readState reads the pull request's state
 * @param given.started the `url@head` keys the pool remembers as started, as read before this start
 * @param given.record records a start in the pool's memory file, so the pool sees it on its next sweep: the seat's label, and the `url@head` key
 * @param given.now the clock a start's look is stamped with
 */
export async function reviewOnDemand({ url, head, port, readState, started, record, now = Date.now }: OnDemandGiven): Promise<ReviewAnswer> {
  if (!PULL_URL.test(url)) return { code: 2, out: `ticket:review: ${JSON.stringify(url)} is not a pull request address (https://github.com/<owner>/<repo>/pull/<number>)` };
  const state = readState(url);
  const at = head ?? state?.head ?? null;
  if (at === null) return { code: 1, out: `ticket:review: ${url} could not be read, so it has no head to review` };
  const posted = postedReviewAnswer({ url, state, at, word: state === null ? "" : (reviewWordAt(state.reviews, at) ?? "dismissed") });
  if (posted !== null) return posted;
  const held = await heldAnswer({ url, at, port, started });
  if (held !== null) return held;
  return await startAnswer({ url, at, state, port, record, now });
}

/**
 * The answer when a review is already posted at `at`: the word the review left and the head it was posted at, or `null` when the state could not be read or holds no posted review. PURE.
 * @param review what the answer is said of
 * @param review.url the pull request's address
 * @param review.state the pull request's state as read, `null` when it could not be read
 * @param review.at the head the review would be posted at
 * @param review.word the word the newest review at `at` left, `dismissed` when none was read
 */
function postedReviewAnswer({ url, state, at, word }: PostedReviewGiven): ReviewAnswer | null {
  if (state === null || !isReviewPostedAt(state.reviews, at)) return null;
  return { code: 0, out: `ticket:review: already reviewed at ${at.slice(0, 8)}: ${word}, so nothing is started for ${url}` };
}

async function heldAnswer({ url, at, port, started }: HeldGiven): Promise<ReviewAnswer | null> {
  if (await port.live({ pr: url, head: at })) return { code: 0, out: `ticket:review: a reviewer is already working on ${url} at ${at.slice(0, 8)}` };
  if (started.has(`${url}@${at}`)) return { code: 0, out: `ticket:review: a reviewer was already started for ${url} at ${at.slice(0, 8)}, so none is started again` };
  return null;
}

async function startAnswer({ url, at, state, port, record, now }: StartGiven): Promise<ReviewAnswer> {
  const launched = await port.start({ pr: url, head: at });
  if ("refusal" in launched) return { code: 1, out: `ticket:review: ${launched.refusal}` };
  record(launched.label, `${url}@${at}`, { head: at, unclaimed: launched.unclaimed, look: { at: now(), body: String(state?.view.body ?? ""), seat: launched.label } });
  return { code: 0, out: `ticket:review: ${startedWords(launched, url, at)}` };
}
