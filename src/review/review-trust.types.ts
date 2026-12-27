import type { HostConfig } from "../host/host-config.ts";
import type { Unreadable } from "../lib/unreadable.types.ts";

/** The logins the host declares as its own, in the two shapes `gh pr list --json author` spells them: `exact` names an account and `pattern` names an App's bot login. */
export type DeclaredIdentities = { exact: readonly string[]; pattern: readonly RegExp[]; };

/** The seams of `declaredIdentities`: the host declaration, or the failure when there is none to read, and the user-account config directories beside it. */
export type DeclaredIdentitiesOptions = { host?: HostConfig | Unreadable; configDirectories?: readonly string[]; };

/** The options of `workersAppLogin`: the host declaration, or the failure when there is none to read, which is read from the home checkout when it is omitted. */
export type WorkersAppLoginOptions = { host?: HostConfig | Unreadable; };

/** The fields of a pull request that decide its trust: whether it comes from a fork, and its author. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- GitHub gives `author: null` for a deleted account, and a query that does not select the field leaves it out
export type TrustedPullRequest = { isCrossRepository?: unknown; author?: { login?: unknown; } | null; };

/** The way the verdict door is run: the script, its arguments, and the environment it is given. */
export type DoorRun = (file: string, arguments_: string[], environment: Record<string, string>) => void;

/** A live outside reviewer: the session it runs in, and the pull request it reviews. */
export type OutsideReviewerSession = { session: string; pr: number; };

/** The one field of an order a test reads: its cause. */
export type MadeOrder = { cause: string; };
