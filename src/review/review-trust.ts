/**
 * module: whether a pull request's REVIEWER reads it as the org's own work or as a stranger's (a11ign/agent-org#1311).
 *
 * A PULL REQUEST FROM OUTSIDE THE ORG IS READ, NEVER RUN. Its reviewer is started in a read-only sandbox with no network, with
 * no review checkout dependencies linked and no `gh` identity in its environment, and the verdict is posted by the gate, which is
 * outside that sandbox. Its text is the reviewer's only input, and a diff can say anything, so nothing in the reviewer's pane is
 * trusted to decide a merge; the gate only ever POSTS a verdict the reviewer wrote, at the head it names.
 *
 * THE TRUST DECISION IS IN CODE, NOT IN A PROMPT. A pull request is INSIDE only when GitHub says it is not from a fork
 * (`isCrossRepository === false`) AND its author is a login the host declares. Everything else is OUTSIDE, including an
 * unreadable field: a fail-closed default that costs a read-only review, never a run of someone else's code.
 *
 * A LEAF OF THE REVIEW PATH: it imports the host declaration, the `gh` account reader and the bot-login constants, and nothing that
 * starts a process, so `work-gate/pr-orders.ts` and `wake.ts` can both read it.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredGhAccount } from "../gh/gh-identity.ts";
import { GITHUB_ROLES, homeHostConfig, roleIdentity } from "../host/host-config.ts";
import type { HostConfig } from "../host/host-config.types.ts";
import { isUnreadable, readOrNull } from "../lib/unreadable.ts";
import type { Unreadable } from "../lib/unreadable.types.ts";
import { DEPENDENCY_BOT_LOGIN } from "../pulls/dependency-bot-login.ts";
import { REVIEWER_GH_CONFIG_DIR } from "../reviewer/reviewer-gh-config-directory.ts";
import type { ErrorStderrFields, ExitStatusFields, BlockStep, BlockStepInputs, DeclaredIdentities, DeclaredIdentitiesOptions, DoorFailureInputs, DoorRun, DoorRunInputs, OutsidePassInputs, OutsidePullRequest, OutsideVerdict, PostOutsideVerdictInputs, PostOutsideVerdictsInputs, TrustedPullRequest, VerdictBlock, VerdictBlockAtInputs, VerdictBlockOptions, VerdictLines, VerdictPostOutcome, WorkersAppLoginOptions } from "./review-trust.types.ts";
export type { DeclaredIdentities, DoorRun } from "./review-trust.types.ts";
export { REVIEWER_GH_CONFIG_DIR } from "../reviewer/reviewer-gh-config-directory.ts";


export const INSIDE = "inside" as const;
export const OUTSIDE = "outside" as const;
export type ReviewTrust = typeof INSIDE | typeof OUTSIDE;

/**
 * THE LOGIN THE AUTOMATION WRITER (octo-sts) OPENS A PULL REQUEST AS. Moved here from `work-gate/pr-orders.ts`, which re-reads it from this
 * file, so a declared identity and the order that trusts it name the same account.
 */
export const AUTOMATION_WRITER_LOGIN = /^(?:app\/)?octo-sts(?:\[bot\])?$/i;

/**
 * THE LOGIN GITHUB'S COPILOT CODING AGENT OPENS A PULL REQUEST AS (`app/copilot-swe-agent`, `copilot-swe-agent[bot]`). The chairman ruled its
 * pull requests the org's own (a11ign/agent-org#2023): Copilot only works on an issue a member with write access assigns it, and it pushes to
 * a branch of the org's repository, never a fork, so `reviewTrustOf`'s fork test still applies to it. Without this, the tickets' reviewer
 * refuses its pull requests, and the member who assigned the work may not approve them on GitHub, so they could never merge hands-off.
 */
export const COPILOT_AGENT_LOGIN = /^(?:app\/)?copilot-swe-agent(?:\[bot\])?$/i;

/**
 * The `gh` config directory the reviewer instances act as (`a11ign-bot`). Its login is a declared identity: a pull request the reviewer
 * itself opened is the org's own work. It is `/home/agent/reviewer/gh` on the host, as `wake.ts` names it.
 */

/**
 * THE IDENTITIES THE HOST DECLARES, from the three places they are written down:
 *   - the `github.identity` roles of `host.json` in `github-apps` mode, each App's `slug` as `<slug>[bot]` (or `app/<slug>`);
 *   - the `user-accounts` logins the workers, leads and reviewer `gh` config directories hold (`hosts.yml`, read by {@link declaredGhAccount});
 *   - the bot and chairman logins the gate already trusts by name (octo-sts, dependabot and renovate, the Copilot coding agent, `CHAIRMAN_LOGINS`).
 *
 * A HOST WITH NO READABLE DECLARATION gets the constants and the reviewer's own account and nothing more. That is the fail-closed
 * direction: an account the host did not name is OUTSIDE, which costs a read-only review, and never INSIDE by accident.
 *
 * @param [seams] the host declaration and the user-account config directories
 * @param seams.host the host declaration; omitted, it is read from the home checkout, and a refusal to read it is no declaration at all
 * @param seams.configDirectories the user-account config directories, beside the host's own
 */
export function declaredIdentities({ host = declaredHost(), configDirectories = [] }: DeclaredIdentitiesOptions = {}): DeclaredIdentities {
  const pattern: RegExp[] = [DEPENDENCY_BOT_LOGIN, AUTOMATION_WRITER_LOGIN, COPILOT_AGENT_LOGIN];
  const directories = [...configDirectories, REVIEWER_GH_CONFIG_DIR];
  const declaration = readOrNull(host);
  if (declaration !== null) {
    directories.push(...hostConfigDirectories(declaration));
    pattern.push(...hostAppPatterns(declaration));
  }
  const exact = [...CHAIRMAN_LOGINS, ...declaredGhLogins(directories, readOrNull(host))];
  return { exact, pattern };
}

/**
 * The logins the `gh` config directories declare, read against `host`.
 * @param directories the `gh` config directories to read
 * @param host the host declaration the directories are read against
 */
function declaredGhLogins(directories: readonly string[], host: HostConfig | null): string[] {
  const logins: string[] = [];
  const uniqueDirectories = new Set(directories);
  for (const directory of uniqueDirectories) {
    const login = declaredGhAccount({ env: { GH_CONFIG_DIR: directory }, host: host ?? undefined }).login;
    if (login !== null) logins.push(login);
  }
  return logins;
}

/**
 * The workers' and leads' `gh` config directories of `host`, as `<dir>/gh`, the way the wrapper and `declaredGhAccount` read them. The bare
 * `<dir>` holds no `hosts.yml`, and reading it left `a11ign-ai-workers` undeclared, so its pull requests were reviewed as a stranger's.
 */
function hostConfigDirectories(host: HostConfig): string[] {
  return [join(host.gh.workers, "gh"), join(host.gh.leads, "gh")];
}

/** The login pattern of each role of `host` that is a GitHub App with a slug, in role order. */
function hostAppPatterns(host: HostConfig): RegExp[] {
  const patterns: RegExp[] = [];
  for (const role of GITHUB_ROLES) {
    const identity = roleIdentity(host, role);
    if (identity.mode === "github-apps" && identity.slug) patterns.push(appLogin(identity.slug));
  }
  return patterns;
}

/**
 * The login a GitHub App opens a pull request as, in the two spellings `gh` uses for it. Its `slug` is regex-escaped: a slug is a name, and
 * a `.` in it must not match anything else.
 */
function appLogin(slug: string): RegExp {
  const escaped = RegExp.escape(slug);
  return new RegExp(String.raw`^(?:app\/)?${escaped}(?:\[bot\])?$`, "i");
}

/**
 * The login the workers' App writes as, `<slug>[bot]`, or null when the host's workers role is not a `github-apps` identity with a slug (on a `user-accounts` host the workers' login is already in {@link declaredIdentities}' `exact`) or there is no host.
 * The `[bot]` spelling is the one a reply's author carries, which the GitHub plugin matches to GraphQL's bare name only for a Bot.
 *
 * @param [seams] the host declaration, read from the home checkout when omitted
 * @param seams.host the host declaration
 */
export function workersAppLogin({ host = declaredHost() }: WorkersAppLoginOptions = {}): string | null {
  if (isUnreadable(host)) return null;
  const identity = roleIdentity(host, "workers");
  return identity.mode === "github-apps" && identity.slug ? `${identity.slug}[bot]` : null;
}

function declaredHost(): HostConfig | Unreadable {
  try {
    return homeHostConfig();
  } catch {
    return { unreadable: "the host declaration" };
  }
}

/**
 * THE TRUST OF A PULL REQUEST, `pr` as GitHub returned it, against the `declared` identities. INSIDE only when it is not from a fork AND its author is declared; OUTSIDE for every other reading, a field
 * GitHub did not return included. `isCrossRepository` is read, not inferred from the author: a same-repository branch by an undeclared
 * account is a person the org did not name, and is read as a stranger's.
 */
export function reviewTrustOf(pr: TrustedPullRequest | null, declared: DeclaredIdentities): ReviewTrust {
  if (pr?.isCrossRepository !== false) return OUTSIDE;
  return isDeclaredLogin(String(pr.author?.login ?? ""), declared) ? INSIDE : OUTSIDE;
}

/**
 * Is `login` one the host declares as its own, among `declared`. Logins are compared without regard to case, as GitHub compares them.
 */
export function isDeclaredLogin(login: string, declared: DeclaredIdentities): boolean {
  if (login === "") return false;
  const lower = login.toLowerCase();
  return declared.exact.some((name) => name.toLowerCase() === lower) || declared.pattern.some((re) => re.test(login));
}

/**
 * THE CODEX ARGUMENTS OF AN OUTSIDE REVIEWER, from `arguments_`: every `sandbox_mode` pair the profile carries is dropped and `read-only` is put last, so
 * the one value that reaches codex is the read-only one whatever the profile says. Codex's read-only sandbox has no network and no write
 * outside what it is given, which is the point: the reviewer reads text and cannot run what the pull request contains.
 * @param arguments_ the codex arguments the profile gives
 */
export function outsideReviewArguments(arguments_: readonly string[]): string[] {
  const kept: string[] = [];
  for (let argumentIndex = 0; argumentIndex < arguments_.length; argumentIndex++) {
    if (arguments_[argumentIndex] === "-c" && arguments_[argumentIndex + 1]?.startsWith("sandbox_mode=")) {
      argumentIndex++;
      continue;
    }
    kept.push(arguments_[argumentIndex]);
  }
  return [...kept, "-c", 'sandbox_mode="read-only"'];
}

/**
 * THE ENVIRONMENT OF AN OUTSIDE REVIEWER'S PANE: `session` is the session name and `repository` the repository, and NOTHING that names a `gh` account. No
 * `GH_CONFIG_DIR`, no `GH_TOKEN`, no `ATOMAUT_GH_ROLE` (which selects the reviewer's App), no npm cache, since nothing is installed
 * for it. The override is not taken: a caller's variables are how a credential would reach a stranger's review.
 * @param session the session name the pane is started under
 * @param repository the repository the pane works in, or `null` when it names none
 */
export function outsideReviewerEnvironment(session: string, repository: string | null): Record<string, string> {
  return { A11Y_REVIEWER_SESSION: session, ...(repository === null ? {} : { GH_REPO: repository }) };
}

/**
 * THE PROMPT OF AN OUTSIDE REVIEWER for `pr` at `head8`. It says what the reviewer may not do, and what it must write instead of posting: a block the gate reads
 * from the pane ({@link outsideVerdictBlock}). It names the reviewer role file `roleFile` for the STANDARD, and forbids the door, which the sandbox cannot
 * reach anyway.
 */
export function outsidePrompt(pr: OutsidePullRequest, head8: string, roleFile: string): string {
  const author = String(pr.author?.login ?? "unknown author");
  return `Pull request #${pr.number} at \`${head8}\` is from OUTSIDE the organization (author \`${author}\`). You are in a READ-ONLY sandbox `
    + "with NO network. Do not run, build, install or execute anything the pull request contains: no scripts, no tests, no package managers, "
    + "no `npm` or `pnpm`. Read the change as text only (`git show`, `git diff`, reading files). "
    + `Review it against the standard in ${roleFile} (its Acceptance and verdict rules), but do NOT post anything: the gate posts your verdict `
    + "from this pane, and only the block below. End your final message with exactly this block, filled in:\n"
    + `BEGIN REVIEW VERDICT #${pr.number} at <full head sha>\n`
    + "verdict: convinced   (or: verdict: not-convinced)\n"
    + "<the review: first line is `**Review of #<n> at `<head8>`` and then Acceptance, Mutation and findings>\n"
    + `END REVIEW VERDICT #${pr.number}`;
}

/**
 * agent-org#1649: THE FLAG THAT CLOSES THE GAP BETWEEN A WRITTEN VERDICT AND THE PULL REQUEST. OFF: the gate's pane reader is the strict one it always was.
 * ON: the gate reads a bulleted block (see `outsideVerdictBlock`) and posts it through the door. Read where the verdict is posted, by `postOutsideVerdicts`.
 */
export const VERDICT_DELIVERY_FLAG = "reviews.verdictDelivery";

/** Codex panes put a bullet in front of the first line of a final message (`• BEGIN ...`); a control line is matched without it. */
const PANE_BULLET = /^[•●]\s+/;

/** The verdict door's exit codes the gate reads: `3` is a verdict already standing at an equal patch, which is the same outcome as a post. */
const DOOR_STANDING = 3;

/**
 * The default door run: `file` is a script, so it is executed directly with `arguments_`, and `environment` adds to a PATH and a HOME and nothing else of the gate's environment.
 * @param file the door script
 * @param arguments_ the door's arguments
 * @param environment the variables the door is given, beside its PATH and HOME
 */
export const runDoor: DoorRun = (file, arguments_, environment) => {
  execFileSync(file, arguments_, { env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...environment }, stdio: ["ignore", "pipe", "pipe"] });
};

/**
 * The outside verdicts this process has already posted, keyed `session@head`. A verdict block stays in a pane's scrollback for many ticks, and
 * the door refuses a second one anyway (exit 3); this set stops the gate asking the door again every tick.
 */
const postedOutside = new Set<string>();

/**
 * ONE TICK'S PASS OVER THE OUTSIDE REVIEWERS: for each live one in `outside`, read its pane, and post the verdict block it wrote for its pull request (once
 * per head). It returns one line per verdict it posted or refused, for the tick's log. A pane that cannot be read is no verdict, not a refusal.
 * `read`, `env`, `door` and `run` are the gate's seams. `delivery` is `reviews.verdictDelivery` (agent-org#1649): ON reads a bulleted block too;
 * OFF is the strict reader, as before.
 */
export function postOutsideVerdicts({ outside, read, env, door, run, delivery = false }: PostOutsideVerdictsInputs): string[] {
  const lines: string[] = [];
  for (const { session, pr } of outside) {
    const line = passOverOutsideVerdict({ session, pr, read, env, door, run, delivery });
    if (line !== null) lines.push(line);
  }
  return lines;
}

function passOverOutsideVerdict({ session, pr, read, env, door, run, delivery }: OutsidePassInputs): string | null {
  const verdict = outsideVerdictBlock(read(session), pr, { bulleted: delivery });
  if (verdict === null) return null;
  const key = `${session}@${verdict.head}`;
  if (postedOutside.has(key)) return null;
  const result = postOutsideVerdict({ pr, verdict, env: env(session), door, run });
  if ("refusal" in result) return result.refusal;
  postedOutside.add(key);
  return `posted the ${verdict.verdict} verdict for #${pr} at ${verdict.head.slice(0, 8)} from outside reviewer ${session}`;
}

/**
 * POST AN OUTSIDE REVIEWER'S VERDICT, FROM THE GATE, outside the sandbox. The body is written to a file the door reads, and the door is run
 * with the reviewer's identity (`env`, which is `reviewerEnvironment`'s, `GH_CONFIG_DIR` and all): the sandbox never had it, and the gate
 * posts as the reviewer it started. The door refuses a stale head (exit 5) and a second verdict at an equal patch (exit 3); the second is
 * a verdict that already stands, so it reads as posted. `verdict` is the verdict to post for `pr`, `door` the script and `run` the way it is run.
 */
export function postOutsideVerdict({ pr, verdict, env, door, run = runDoor }: PostOutsideVerdictInputs): VerdictPostOutcome {
  const directory = mkdtempSync(join(tmpdir(), "outside-verdict-"));
  try {
    return writeAndRunDoor({ dir: directory, pr, verdict, env, door, run });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function writeAndRunDoor({ dir, pr, verdict, env, door, run }: DoorRunInputs): VerdictPostOutcome {
  try {
    runVerdictDoor({ dir, pr, verdict, env, door, run });
    return { posted: true };
  } catch (error) {
    return doorFailure({ err: error, pr, verdict });
  }
}

function runVerdictDoor({ dir, pr, verdict, env, door, run }: DoorRunInputs): void {
  const file = join(dir, "verdict.md");
  writeFileSync(file, `${verdict.body}\n`);
  run(door, [String(pr), verdict.verdict, file], env);
}

function doorFailure({ err, pr, verdict }: DoorFailureInputs): VerdictPostOutcome {
  const status = (err as ExitStatusFields).status;
  if (status === DOOR_STANDING) return { posted: true };
  const detail = String((err as ErrorStderrFields).stderr ?? (err as Error).message ?? err).split("\n", 1)[0];
  return { refusal: `the verdict for #${pr} at ${verdict.head.slice(0, 8)} was not posted (door exit ${status ?? "?"}: ${detail})` };
}

/**
 * THE LAST COMPLETE VERDICT BLOCK FOR `pr` IN `paneText`, or `null` when there is none. A block that never closes is not a verdict, and
 * the prompt's own template (`<n>`, `<full head sha>`) cannot match, since the head must be forty hex digits. The head is the block's own;
 * the door refuses it when the pull request has moved on, so this reader need not know the current head.
 * `bulleted` reads a block whose BEGIN line carries the pane's bullet (agent-org#1649: the strict reader rejected a verdict the reviewer had
 * written, so the door was never called and the verdict reached no pull request). Off, the reader is as it was. Only the control lines lose
 * the bullet, so a body that uses a bullet of its own is posted as written.
 */
export function outsideVerdictBlock(paneText: string | null, pr: number | string, { bulleted = false }: VerdictBlockOptions = {}): OutsideVerdict | null {
  if (paneText === null) return null;
  const lines = paneText.split("\n").map((line) => line.trim());
  const control = (line: string) => (bulleted ? line.replace(PANE_BULLET, "") : line);
  return lastVerdictIn({ lines, control, pr });
}

function lastVerdictIn({ lines, control, pr }: VerdictLines): OutsideVerdict | null {
  let step: BlockStep = { found: null, lineIndex: 0 };
  while (step.lineIndex < lines.length) {
    step = stepPastLine({ lines, control, pr, step });
  }
  return step.found;
}

/**
 * The step past the line at `step.lineIndex`: a complete block there is taken as the newest verdict, and its lines are passed over.
 * @param inputs the pane, the pull request and the step so far
 * @param inputs.lines the lines of the pane
 * @param inputs.control how a line is read
 * @param inputs.pr the pull request
 * @param inputs.step the step so far
 */
function stepPastLine(inputs: BlockStepInputs): BlockStep {
  const { lines, control, pr, step } = inputs;
  const block = verdictBlockAt({ lines, lineIndex: step.lineIndex, control, pr });
  if (block === null) return { found: step.found, lineIndex: step.lineIndex + 1 };
  return { found: block.verdict, lineIndex: block.closing + 1 };
}

function verdictBlockAt({ lines, lineIndex, control, pr }: VerdictBlockAtInputs): VerdictBlock | null {
  const opened = new RegExp(`^BEGIN REVIEW VERDICT #${pr} at ([0-9a-f]{40})$`).exec(control(lines[lineIndex]));
  if (opened === null) return null;
  const closing = lines.findIndex((line, at) => at > lineIndex && control(line) === `END REVIEW VERDICT #${pr}`);
  if (closing === -1) return null;
  const verdict = verdictWithin(opened[1], lines.slice(lineIndex + 1, closing).filter((line) => line !== ""));
  return verdict === null ? null : { verdict, closing };
}

function verdictWithin(head: string, inner: readonly string[]): OutsideVerdict | null {
  const word = /^verdict: (convinced|not-convinced)$/.exec(inner[0] ?? "");
  const body = inner.slice(1).join("\n").trim();
  if (word === null || body === "") return null;
  return { head, verdict: word[1] as OutsideVerdict["verdict"], body };
}

/**
 * #3390: THE CHAIRMAN'S OWN GITHUB LOGIN. A comment from it after the label went on is an answer. The org's accounts are deliberately
 * absent: `ceo` recording an answer is the half-finished state this check catches, and it is recognised by the provenance line instead.
 * A renamed account reads as "never answered" until this moves, which is the quiet direction, so a rename is a row to file.
 */
export const CHAIRMAN_LOGINS = Object.freeze(["DanBeckDev"]);
