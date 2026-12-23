// @ts-check
import { publishResult } from "../../ticket-mode/pool-outcome.ts";
import { publishBriefText } from "../../ticket-mode/worker-files.ts";
import type { PublishedPull, Publisher, PublishResult } from "../contracts/publisher.ts";

/**
 * The publish protocol is core's, not Slack's: the brief and the outcome reading say nothing of a chat service, so the fake uses them and the contract suite holds them to it.
 * @param connectors the connector patterns the fake reports for its run
 * @param agent the model and effort the fake reports for its run
 */
export function createFakePublisher(connectors: readonly string[] = ["^mcp__fake_chat__"], agent: Readonly<{ model: string; effort: string }> = { model: "haiku", effort: "low" }) {
  const briefs: { dir: string; prs: readonly PublishedPull[]; run: string }[] = [];
  const results: PublishResult[] = [];
  const publisher: Publisher = {
    briefText(request) {
      briefs.push(request);
      return publishBriefText(request);
    },
    connectors: () => connectors,
    agent: () => agent,
    result(outcomeText, dir) {
      const result = publishResult(outcomeText, dir);
      results.push(result);
      return result;
    },
  };
  return Object.assign(publisher, { briefs, results });
}
