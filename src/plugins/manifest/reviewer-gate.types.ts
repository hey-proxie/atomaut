/** The reviewer gate's modules as the reviewer plugin calls them. */
import type { MemoryFolderPlace } from "../../ticket-mode/memory-folder/place.types.ts";
import type { ReviewDiff } from "../../ticket-mode/reviewer-gate/review-diff.types.ts";
import type { ReviewTrust } from "../contracts/code-host/review.types.ts";
import type { NumberedPull } from "../contracts/code-host-review-view.types.ts";
import type { ReviewerBoard } from "./reviewer.types.ts";

/** The verdict door's run: it throws on a non-zero exit, with the door's stderr. */
export type DoorRun = (file: string, commandArguments: string[], environment: Record<string, string>) => void;

/** The verdict door's run without holding the loop (A11-379): it rejects on a non-zero exit, with the door's `status` and `stderr` on the error. */
export type DoorRunAsync = (file: string, commandArguments: string[], environment: Record<string, string>) => Promise<void>;

/**
 * The heads a verdict may sit at (#3045): `key` is the patch id when it was read and the head's first eight characters otherwise, and `all` is every full head whose patch equals the current head's, current first.
 */
export type ReviewHeadsRead = { head8: string; key: string; all: string[]; wait: "settled" | "running" };

/**
 * The gate's modules as the reviewer plugin calls them, each as the function and its signature (STRUCTURAL, not `typeof import(...)`: this file is reached from nearly every part of core, and a type that
 * names the gate's modules would make all of it depend on them). The real modules are checked against it where core builds the helpers (`reviewing-helpers.ts`), so a drift is a compile error there. They load on
 * a host that has a `primary` (`loadGate`).
 */
export type ReviewerGate = Readonly<{
  wake: Readonly<{
    /** Starts the gate's reviewer for `order`, in a workspace of the session `order.session` names, among the seats `agents` lists, with `options` (its `cwd` is its checkout): its label, workspace and profile, or the refusal. `options.tmpBase` is the base its private `TMPDIR` is made under (A11-303). */
    spawnReviewer(order: Readonly<{ session: string; cause?: string; causeKey?: string; trust?: ReviewTrust }>, agents: { label: string; status: string }[],
      options: Readonly<{ run?: (commandArguments: string[]) => string; env?: Record<string, string>; cwd: string; tmpBase?: string }>): Readonly<{ label: string; workspace: string; profile: Readonly<{ kind: string; model: string; effort: string }> }> | Readonly<{ refusal: string }>;
    /** Makes (or re-points) the seat's review checkout at the head of the pull request `options` names: its path and head, or the refusal. `repoRoot` is a clone the project does not declare. */
    prepareReviewCheckout(options: Readonly<{ pr: number; session: string; trust?: ReviewTrust; repoRoot?: string }>): Readonly<{ path: string; head: string }> | Readonly<{ refusal: string }>;
    /** Removes the seat's review checkout that `options` names: null, or why it could not be removed. */
    removeReviewCheckout(options: Readonly<{ pr: number; session: string; key?: string; repoRoot?: string }>): string | null;
    uncommittedPathsOf(path: string): string[];
    reviewCheckoutPath(session: string): string;
    /** Closes every workspace under the label of `session`, using `dependencies`: whether they all closed. */
    closeReviewer(session: string, dependencies: Readonly<{ run: (commandArguments: string[]) => string; warn: (line: string) => void }>): boolean;
    /** The environment the reviewer role of `session` runs with, `override` laid over it, in the checkout `tree`. */
    reviewerEnvironment(session: string, override?: Record<string, string>, tree?: string): Record<string, string>;
    /** The reviewer App's token mint for `app`: what it answers for a checkout is the reason it could not, or null when the checkout has a token. */
    reviewerTokenMinter(app: unknown): (tree: string) => string | null;
    reviewerAppOf(): unknown;
    /**
     * The same steps without holding the loop (A11-379, reviewer contract 2.0): each answers what the member above answers, as a promise, over the async runners (`git`, the install, the mint and `herdr` run through `execAsync`). The port makes no
     * synchronous spawn; the members above are the synchronous forms. `expected` is the pull request's reported head and its branch: the async checkout alone takes it, and fetches the branch when the pull reference cannot be (HEY-262). `order`, `agents` and `options` are what the member above takes.
     */
    spawnReviewerAsync(order: Readonly<{ session: string; cause?: string; causeKey?: string; trust?: ReviewTrust; model?: string; engine?: "claude"; hidden?: string }>, agents: { label: string; status: string }[],
      options: Readonly<{ run?: (commandArguments: string[]) => Promise<string>; env?: Record<string, string>; cwd: string; tmpBase?: string; memoryFolders?: MemoryFolderPlace | undefined; scopePane?: ReviewerBoard["scopePane"] }>): Promise<Readonly<{ label: string; workspace: string; profile: Readonly<{ kind: string; model: string; effort: string }> }> | Readonly<{ refusal: string }>>;
    prepareReviewCheckoutAsync(options: Readonly<{ pr: number; session: string; trust?: ReviewTrust; repoRoot?: string; expected?: Readonly<{ head: string; branch: string }> }>): Promise<Readonly<{ path: string; head: string; note?: string }> | Readonly<{ refusal: string }>>;
    removeReviewCheckoutAsync(options: Readonly<{ pr: number; session: string; key?: string; repoRoot?: string }>): Promise<string | null>;
    /** The pull request's own diff (A11-375), for the `options` its pull request, seat, base and head name: its base fetched by name, and the head's files against the merge base with it, as the code host lists them; or the refusal. `repoRoot` is the checkout's. */
    reviewDiffAsync(options: Readonly<{ pr: number; session: string; base: string; head: string; repoRoot?: string }>): Promise<ReviewDiff | Readonly<{ refusal: string }>>;
    uncommittedPathsOfAsync(path: string): Promise<string[]>;
    didCloseReviewerAsync(session: string, dependencies: Readonly<{ run: (commandArguments: string[]) => Promise<string>; warn: (line: string) => void }>): Promise<boolean>;
    reviewerTokenMinterAsync(app: unknown): (tree: string) => Promise<string | null>;
  }>;
  trust: Readonly<{ INSIDE: ReviewTrust; runDoor: DoorRun; runDoorAsync: DoorRunAsync }>;
  config: Readonly<{ homeProjectDeclaration(): Readonly<{ code: readonly Readonly<{ key: string; repo: string }>[] }> }>;
  identity: Readonly<{ REPO: string }>;
  orders: Readonly<{
    /** The gate's own verdict prompt for `pr`, a pull request (as the code host read it, plus its repository's key), and its `heads`. */
    awaitingVerdictPrompt(pr: NumberedPull, heads: ReviewHeadsRead): string;
    reviewHeadsOf(pr: NumberedPull, head: string, wait: "settled" | "running"): ReviewHeadsRead;
    /** The reviewer role file that `pr`'s reviewer reads, as the gate's prompt names it. */
    reviewerRoleFile(pr: NumberedPull): string;
  }>;
  doorPath: Readonly<{ reviewerDoorPath(): string }>;
  host: Readonly<{ HOST_CONFIG_ENV: string; hostConfigPath(): string }>;
}>;
