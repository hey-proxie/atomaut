// @ts-check
import { publishResult } from "../../ticket-mode/pool-settle/pool-outcome.ts";
import { publishBriefText } from "../../ticket-mode/worker-files/worker-files.ts";
import type { Publisher, PublishResult } from "../contracts/publisher.types.ts";
import type { FakeBrief, FakePublisherOptions } from "./publisher.types.ts";

/**
 * The publish protocol is core's, not Slack's: the brief and the outcome reading say nothing of a chat service, so the fake uses them and the contract suite holds them to it.
 * @param options the connector patterns the fake reports for its run, and the model and effort it reports
 * @param options.connectors the connector patterns the fake reports for its run
 * @param options.agent the model and effort the fake reports for its run
 */
export function createFakePublisher({ connectors = ["^mcp__fake_chat__"], agent = { model: "haiku", effort: "low" } }: FakePublisherOptions = {}) {
  const briefs: FakeBrief[] = [];
  const results: PublishResult[] = [];
  const publisher: Publisher = {
    briefText: (request) => recordBrief(briefs, request),
    connectors: () => connectors,
    agent: () => agent,
    result: (outcomeText, directory) => recordResult(results, outcomeText, directory),
  };
  return Object.assign(publisher, { briefs, results });
}

function recordBrief(briefs: FakeBrief[], request: FakeBrief): string {
  briefs.push(request);
  return publishBriefText(request);
}

function recordResult(results: PublishResult[], outcomeText: string, directory: string): PublishResult {
  const result = publishResult(outcomeText, directory);
  results.push(result);
  return result;
}
