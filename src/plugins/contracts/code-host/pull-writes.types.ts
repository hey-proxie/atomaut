/** Code host contract: changing pull requests. */

/**
 * What {@link CodeHost.updateBranch} did (contract 1.15): the branch was brought up to date (`updated`), it conflicts with its base and was left as it was (`conflict`), it already has its base (`up-to-date`), or the host refused for another reason, in its own first line (`refused`), such as a head that moved since it was read.
 */
export type UpdateBranchResult = Readonly<{ kind: "updated" }> | Readonly<{ kind: "conflict" }> | Readonly<{ kind: "up-to-date" }> | Readonly<{ kind: "refused"; reason: string }>;

/** What a stack retarget sweep reads and moves: the open pull requests of a run, the bases it stacked on, and the default branch of each repository. */
export type RetargetRequest = Readonly<{
  urls: readonly string[];
  previous: Readonly<Record<string, string>>;
  /** The branches the run's blockers' pull requests are on: the only bases this run was stacked on, so the only ones a retarget may move. */
  stacked: ReadonlySet<string>;
  /** The default branch of each repository, read once for the sweep (by `owner/repo`). */
  defaults: Map<string, string>;
  log: (line: string) => void;
  /** OPTIONAL (contract 5.10). Told of a pull request the sweep could not read, with why, in place of the line `log` would get. */
  onUnread?: (url: string, why: string) => void;
}>;

/** What the board does to a pull request, short of merging it: updating its branch, closing it, commenting on it and retargeting a stack. */
export interface CodeHostPullWrites {
  /**
   * Brings the branch of the pull request at `url` up to date with its base (contract 1.15), as the workers' account, provided its head is still `expectedHead`: a head that moved since the caller read it is `refused`, not raced. Never throws: a host that cannot say
   * answers `refused` with a reason, and an address that is no pull request of the host is `refused`. A host without it cannot update a branch, and the board then holds a pull request as it did before.
   */
  updateBranch?(url: string, expectedHead: string): Promise<UpdateBranchResult>;
  /**
   * Closes the pull request at `url` with `comment` posted on it (contract 1.23), as the workers' account: the board closes a member of a stack that holds nothing of its own, and never a person's pull request. REJECTS (4.0), with the host's own first line, when the pull request cannot be
   * closed, and for an address that is no pull request of the host; it answers nothing, so a caller never reads a refusal as a close. A pull request that is already closed is not an error. A host without it cannot close, and the board then says on the card that the pull request is to be closed.
   */
  closePull?(url: string, comment: string): Promise<void>;
  /**
   * Posts `comment` on the pull request at `url` as the workers' account (contract 1.26): the board records the result of a re-review the verdict door refused on the pull request itself. REJECTS (4.0), with the host's own first line, when the comment
   * cannot be posted (an address that is no pull request of the host included), so no caller reads a refusal as a post.
   */
  commentOnPull?(url: string, comment: string): Promise<void>;
  /**
   * Writes the account's one notice on the pull request at `url` (contract 5.21, HEY-679): edits its own comment that opens with the marker of `notice` to read its body, or posts the body when it has none. The body opens with the marker. REJECTS (4.0), with the host's own first line, when it
   * cannot be written, an address that is no pull request of the host included. A host without it cannot edit, and the board then posts one comment when a hold starts and one when it ends, through `commentOnPull`.
   */
  setPullNotice?(url: string, notice: Readonly<{ marker: string; body: string }>): Promise<void>;
  /**
   * The note each open pull request of the sweep needs, by URL, after the retargets that are due are made: a merged base is moved to the default branch, a base whose
   * branch is gone with nothing merged from it is moved too (A11-501), and a retarget that fails is said. A pull request that cannot be read keeps the note it had, and its head is never touched.
   * @param sweep the retargets the sweep makes due
   */
  sweepRetargets(sweep: RetargetRequest): Promise<Record<string, string>>;
}
