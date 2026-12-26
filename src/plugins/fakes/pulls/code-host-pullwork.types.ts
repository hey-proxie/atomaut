import type { RowsPullwork } from "../../contracts/code-host-rows-pullwork.types.ts";

/** What a test seeds for this section beyond the world's rows and pull requests. */
export type FakePullwork = {
  /** The login the next pull request is authored as, or `null` when no read can say; then `loginFailures` are the reasons. */
  login: string | null;
  loginFailures: string[];
  /** The labels the repository holds; `null` is a repository that holds every label asked of it. */
  repoLabels: Set<string> | null;
  /** The commit a branch of a repository is at, by `<repo>:<branch>`; a branch not here is one the repository does not hold. */
  branches: Map<string, string>;
  /** The pages of the pull requests' head refs whose answer is not a list of refs, by page number, with the words the caller refuses in. */
  unreadablePages: Map<number, string>;
  /** Called with the line a write is noted under (`commentOnCheckoutPull #10`) before the write is made: a test throws from it to refuse that one write and not another. */
  onWrite: ((line: string) => void) | null;
  /** Pull requests GitHub lists as closing a row (`<repo>#<row>`) that the fake holds none of, so a read of one is `null`: a closing pull request the caller cannot read. */
  closingUnread?: Map<string, { number: number; repo: string }[]>;
};

/** The fake argument lists the pullwork operations answer with, one builder per step of a create. */
export type PullworkBuilders = Pick<RowsPullwork, "pullWriteArguments" | "armArgumentsAfterCreate" | "labelArgumentsAfterCreate" | "labelCreateArguments">;
