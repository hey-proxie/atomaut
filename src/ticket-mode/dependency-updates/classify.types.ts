/** An update the agent has to make by hand: the package, the versions as the title names them, and the semver major it moves to. */
export type MajorUpdate = Readonly<{ kind: "major"; package: string; from: string; to: string; major: number; ecosystem: string | null }>;
/** A grouped update: its name as the title or the branch gives it. */
export type GroupUpdate = Readonly<{ kind: "group"; group: string }>;
/** Anything else, with why: a minor, a patch, an Actions sha move, a title that does not parse. */
export type SkippedUpdate = Readonly<{ kind: "skip"; reason: string }>;
/** What a Dependabot pull request is: a major to make by hand, a group, or a skip with its reason. */
export type DependencyUpdate = MajorUpdate | GroupUpdate | SkippedUpdate;
/** The text of a Dependabot pull request that it is classified by: its title as the bot wrote it, and the branch it is opened from. */
export type DependencyPullText = Readonly<{ title: string; headRefName: string }>;

/** The skip a classified pull request carries, which the tests read the reason of. */
export type SkipReason = { reason: string };
