/**
 * The Acceptance refusals for a `cd` into a checkout, for a `tsx` loader, and for a command that needs a credential the job does not have.
 */
import { homeHostConfig, HostConfigRefusalError } from "../../host/host-config.ts";
import { readOrNull } from "../../lib/unreadable.ts";
import type { Unreadable } from "../../lib/unreadable.types.ts";
import { doesNeedToken, handRunDeclaration } from "../command-classes-and-declarations.ts";
import type { CheckoutDependencies } from "./checkout-tsx-and-token-refusals.types.ts";
import { extractAcceptanceSection } from "./pr-body-section-reading.ts";
import { stripTrailingCommentary } from "./pr-body-section-reading/command-text.ts";

/**
 * `cd <dir>` at a command's own position: the start of the line, after `&&` `||` `;` `|` `(`, or opening a
 * `bash -c '...'` string, so a `cd` inside `echo "cd /x"` is prose and is not matched. It is not anchored to
 * the start the way `LEADING_CD` is, because the `bash -c` spelling hides the `cd` one quote deep.
 */
const CD_AT_COMMAND_POSITION = /(?:^|&&|\|\||[;|(]|\b(?:ba|z)?sh\s+-\w*c\s+['"])\s*cd\s+(?:"([^"]*)"|'([^']*)'|([^\s&;|'")]+))/g;

/**
 * #4322: AN ACCEPTANCE THAT `cd`s INTO THIS PROJECT'S OWN PRIMARY CHECKOUT IS REFUSED. CI has no such path (#4318 died three times on
 * `cd: <a checkout>: No such file or directory`), and on the host it reads the PRIMARY checkout, which carries the change
 * only after the merge, so the line passes or fails for the wrong tree. The runner's working directory already is the repository.
 *
 * A `cd` into ANOTHER repository's checkout is not this check's business (the `Hand-run:` convention, unchanged), and a body that
 * DECLARES `Hand-run:` keeps that declaration's meaning: a human runs it and chose the directory. The refusal is for the undeclared line.
 *
 * @param body the row body whose Acceptance commands are read
 * @param tool the CLI to name in the refusal
 * @param [deps] a test names the checkouts; an unreadable primary checkout is "cannot tell" and skips that check
 * @param deps.primaryCheckout the project's own primary checkout, `primaryCheckoutOfHost()` by default
 * @param deps.builtInCheckout #852's: the caller passes `builtInCheckoutOf` (`built-in-checkout.ts`), since this file cannot read
 *   the row's tracker without a cycle; left out is "cannot tell", and so is no separate clone
 */
export function primaryCheckoutCdReason(body: string, tool: string, { primaryCheckout = primaryCheckoutOfHost(), builtInCheckout }: CheckoutDependencies = {}): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands" || handRunDeclaration(body) !== null) return null;
  const primary = readOrNull(primaryCheckout);
  const hits = commandsIntoCheckout(section.commands, primary ?? undefined);
  if (primary !== null && hits.length > 0) return primaryCheckoutRefusal(tool, primary, hits);
  const builtHits = commandsIntoCheckout(section.commands, builtInCheckout);
  if (builtInCheckout === undefined || builtHits.length === 0) return null;
  return builtInCheckoutRefusal(tool, builtInCheckout, builtHits);
}

function commandsIntoCheckout(commands: string[], checkout: string | undefined): string[] {
  return checkout === undefined ? [] : commands.filter((command) => cdIntoCheckout(command, checkout) !== null);
}

function primaryCheckoutRefusal(tool: string, primaryCheckout: string | null, hits: string[]): string {
  return `${tool}: REFUSING -- the Acceptance \`cd\`s into this project's own primary checkout (${primaryCheckout}): `
    + `${hits.map((command) => `\`${command}\``).join(", ")}. CI has no such path, so the \`acceptance\` job dies on `
    + "`No such file or directory` (#4318 did, three times), and on the host the line reads the PRIMARY checkout, which "
    + "carries the change only after the merge -- it would pass or fail for the wrong tree. Drop the `cd` and run the "
    + "command from the repository root, the way every row that works does. A `cd` into ANOTHER repository's checkout is not "
    + "refused here, and a command a human is meant to run takes a `Hand-run: <who runs it and why>` line.";
}

function builtInCheckoutRefusal(tool: string, builtInCheckout: string, builtHits: string[]): string {
  return `${tool}: REFUSING -- the Acceptance \`cd\`s into the clone of the repository this row is built in (${builtInCheckout}): `
    + `${builtHits.map((command) => `\`${command}\``).join(", ")}. The row's tracker is a second tracker, so its pull request lands in `
    + "that repository, and the line would run in that clone's PRIMARY checkout, which carries the change only after the merge -- it "
    + "would pass or fail for the wrong tree, and CI has no such path. Run the command from the worktree root, the way every row that "
    + "works does. A `cd` into a repository this row is not built in is not refused here, and a command a human is meant to run takes "
    + "a `Hand-run: <who runs it and why>` line.";
}

/**
 * The project's own primary checkout, READ FROM THE HOST'S DECLARATION and not typed here (#4322 done-when 4): a project checked out
 * elsewhere is protected the same way. The failure is "cannot tell" -- no declaration is readable, as on a CI runner -- and never "there is
 * none", so the callers skip the check rather than pass it.
 */
function primaryCheckoutOfHost(): string | Unreadable {
  const unreadable: Unreadable = { unreadable: "the primary checkout the host declaration names" };
  try {
    const host = homeHostConfig();
    return host.projects.find((project) => project.id === host.primary)?.checkout ?? unreadable;
  } catch (error) {
    if (error instanceof HostConfigRefusalError) return unreadable;
    throw error;
  }
}

/**
 * The directory inside `checkout` that `command` `cd`s into, or null. A subdirectory counts: it is the same checkout.
 * Only the two spellings #4220 carries (a bare `cd <path> && cmd`, and the same inside `bash -c '...'`) are claimed; `--prefix` and `-C`
 * are not (#4322, done-when 2).
 * @param command the command whose `cd` target is looked for
 * @param checkout the project's own primary checkout
 */
export function cdIntoCheckout(command: string, checkout: string): string | null {
  const root = checkout.replace(/\/+$/, "");
  for (const match of command.matchAll(CD_AT_COMMAND_POSITION)) {
    const target = (match[1] ?? match[2] ?? match[3]).replace(/\/+$/, "");
    if (target === root || target.startsWith(`${root}/`)) return target;
  }
  return null;
}

const TSX_FLAG_OR_EXEC = /(?:(?:--import|--loader)[= ]|\bexec\s+)['"]?tsx(?![\w.-])/;
/**
 * A bare `tsx` runner must stand at a command's own position, the same position `CD_AT_COMMAND_POSITION` reads, because the
 * bare arm of the `no-loader.test.ts` pattern also names `git grep -qE tsx`, which is a good line. `(?![\w.-])` keeps `tsx-codemod`
 * and `tsx.test.ts` out and lets `tsx/esm` through.
 */
const TSX_AT_COMMAND_POSITION = /(?:^|&&|\|\||[;|(]|\b(?:ba|z)?sh\s+-\w*c\s+['"])\s*(?:\w+=\S*\s+)*tsx(?![\w.-])/;

/**
 * agent-org#870: AN ACCEPTANCE THAT LOADS TYPESCRIPT THROUGH `tsx` IS REFUSED. 37 shipped `.acceptance/` files carry the spelling and each new one
 * fails the first time a reviewer runs it (`ERR_MODULE_NOT_FOUND: Cannot find package 'tsx'`, #844 and no verdict posted), because `no-loader.test.ts`
 * reads units and package scripts and never an Acceptance. Node strips the types itself, so the way out is the same line without the loader.
 *
 * A body that DECLARES `Hand-run:` keeps that declaration's meaning, as it does for `primaryCheckoutCdReason`: a human runs it, on a host they chose.
 *
 * @param body the row body whose Acceptance commands are read
 * @param tool the CLI to name in the refusal
 */
export function tsxAcceptanceReason(body: string, tool: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands" || handRunDeclaration(body) !== null) return null;
  const hits = section.commands.filter(doesLoadTypeScriptThroughTsx);
  if (hits.length === 0) return null;
  return `${tool}: REFUSING -- the Acceptance loads TypeScript through \`tsx\`: ${hits.map((command) => `\`${command}\``).join(", ")}. `
    + "`tsx` is not a dependency of this tool (#4389), so the line dies on `ERR_MODULE_NOT_FOUND: Cannot find package 'tsx'` "
    + "on every host and in CI, and no verdict is posted. Node strips the types itself: drop the loader (`--import tsx`, `--import=tsx`, "
    + "`--loader tsx`) and run `node --test <file>`, or run the script as `node <file>` in place of `tsx <file>` or `pnpm exec tsx <file>`. "
    + "A command a human is meant to run takes a `Hand-run: <who runs it and why>` line.";
}

/**
 * Whether `command` loads TypeScript through `tsx`, which is no dependency of this tool and so cannot run on any host or in CI.
 * The one-shot runner `x` is not matched: it fetches `tsx` itself, so it does not fail the way a missing `tsx` package does.
 *
 * @param command the command line to test
 */
export function doesLoadTypeScriptThroughTsx(command: string): boolean {
  return TSX_FLAG_OR_EXEC.test(command) || TSX_AT_COMMAND_POSITION.test(command);
}

/**
 * #2099: THE SAME VERDICT, AT FILING TIME. `pr-open` already writes a refusal a reader can follow; what
 * it cannot do is write it before a builder has claimed the row and built the change. This is that
 * refusal moved to where the filer still has the context -- #879's shape, which `pnpm test` (see
 * `wholeSuiteAcceptanceReason`) has had since #1943 and `gh` has not.
 *
 * A DECLARATION, NEVER A BLANKET REFUSAL, and the ruling is `product-manager`'s on this row: #2084 is a
 * CORRECTLY FILED row whose Acceptance is a deliberate hand-run `gh` command, named per the template's
 * own rule for a command a runner cannot make. Refusing every `gh` Acceptance would refuse a correct row
 * -- and the template already solved exactly this for `fleet` with a declaration rather than a refusal.
 *
 * ONLY THE BARE SPELLING, deliberately. A `$ `-prefixed line classifies `prose` and keeps the
 * `EXECUTED NOTHING` refusal it already gets, which is correct and is not what this row changes: the
 * fault there is that the line was never written as a command, and it needs a different fix from this one.
 *
 * @param body the row body whose Acceptance section is read
 * @param tool the CLI to name in the refusal
 */
export function handRunAcceptanceReason(body: string, tool: string): string | null {
  const section = extractAcceptanceSection(body);
  if (section.kind !== "commands" || handRunDeclaration(body) !== null) return null;
  const hits = section.commands.filter((command) => doesNeedToken(stripTrailingCommentary(command)));
  if (hits.length === 0) return null;
  return handRunRefusal(tool, hits);
}

function handRunRefusal(tool: string, hits: string[]): string {
  return `${tool}: REFUSING to file -- the Acceptance section names ${hits.map((c) => `\`${c}\``).join(", ")}, `
    + "and the `acceptance` job that runs a PR body's commands is given NO credential at all, because it "
    + "alone executes commands taken from an untrusted PR body. Run by it, a `gh` line dies on the "
    + "missing credential; `pr-open` refuses the same string later, when it costs a rewrite by somebody "
    + "with less context than you have now. If a human is meant to run it -- which is a perfectly good "
    + "row -- say so in the body: a `Hand-run: <who runs it and why>` line, the `Acceptance:`/`Closes:`/"
    + "`Not-before:` family, makes the job report `NOT RUN` naming your reason instead. The PR that "
    + "closes the row must then paste that run under a `## Hand-run output` heading (#2118) -- a declared "
    + "hand-run with no pasted output is refused, so know the cost now rather than at `pr-open`. "
    + "Otherwise name a command this job can run.";
}
