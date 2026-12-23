// @ts-check

/** The file a publish run writes in its folder, holding `{ "links": [...] }`: the protocol both the brief and the outcome reading name. */
export const PUBLISHED_FILE = "published.json";

/** A pull request a person chose to publish: its repository and its web address. */
export type PublishedPull = Readonly<{ repo: string; url: string }>;

/** What a publish run settled on: the web address of each message it posted (possibly none), or why it failed. */
export type PublishResult = Readonly<{ links: readonly string[] } | { failure: string }>;

/**
 * A publisher plugin. The run itself stays the board's: a host with no publisher publishes nothing, and the board refuses to queue a publish run.
 */
export interface Publisher {
  /**
   * The run's brief, as markdown: post the pull requests with this machine's instruction, `run`, and write down the messages posted. `{prs}` and `{dir}` are filled in.
   * @param request the folder the run writes in, the pull requests to post, and this machine's instruction
   */
  briefText(request: Readonly<{ dir: string; prs: readonly PublishedPull[]; run: string }>): string;
  /** The connector tools the run may call, as regular expressions anchored at `^mcp__`. */
  connectors(): readonly string[];
  /** The model and effort the publish run runs on (1.1). */
  agent(): Readonly<{ model: string; effort: string }>;
  /**
   * How the run ended, from its outcome file's text and the links file beside it in `dir`, which this reads.
   * @param outcomeText the text of the run's outcome file
   * @param dir the run's folder, holding the links file beside the outcome
   */
  result(outcomeText: string, dir: string): PublishResult;
}
