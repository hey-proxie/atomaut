/** What a publisher plugin needs of core at run time. */
import type { PublishedPull, PublishResult } from "../contracts/publisher.types.ts";

/**
 * What a publisher plugin needs of core at run time, since it imports core's types only (A11-161): THE PUBLISH PROTOCOL IS CORE'S, NOT SLACK'S. The brief the run is given (`publishBriefText`: its
 * `published.json`, its outcome kinds and the line that says a missing skill is a failure) and the reading of its outcome (`publishResult`) say nothing of a chat service, so every publisher builds
 * them the same way, through these.
 */
export type PublishingHelpers = Readonly<{
  briefText(request: Readonly<{ dir: string; prs: readonly PublishedPull[]; run: string }>): string;
  result(outcomeText: string, directory: string): PublishResult;
}>;
