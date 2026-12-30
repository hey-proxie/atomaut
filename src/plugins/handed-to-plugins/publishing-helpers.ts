// @ts-check
import { publishBriefText, publishResult } from "../../ticket-mode/brief-text/publish-protocol.ts";
import type { PublishingHelpers } from "../manifest/publishing.types.ts";

/**
 * The helpers a publisher plugin is given. A plugin imports core's types only (ADR 0001), so the publish protocol reaches a publisher through `deps.publishing`; the protocol is core's, not a chat service's, and the fake publisher and the contract suite use the same functions.
 */
export const publishingHelpers = (): PublishingHelpers => ({
  briefText: (request) => publishBriefText(request),
  result: (outcomeText, directory) => publishResult(outcomeText, directory),
});
