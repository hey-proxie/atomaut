// @ts-check
import { publishResult } from "../../ticket-mode/pool-settle/pool-outcome.ts";
import { publishBriefText } from "../../ticket-mode/worker-files/worker-files.ts";
import type { Publisher, PublishResult } from "../contracts/publisher.types.ts";
import type { FakeAgent, FakeBrief } from "./publisher.types.ts";

/**
 * The publish protocol is core's, not Slack's: the brief and the outcome reading say nothing of a chat service, so the fake uses them and the contract suite holds them to it.
 * @param connectors the connector patterns the fake reports for its run
 * @param agent the model and effort the fake reports for its run
 */
// eslint-disable-next-line unicorn/prefer-options-parameter, unicorn/no-object-as-default-parameter -- callers in held test folders (src/test-host, src/ticket-mode) pass these two positionally and cannot be edited now
export function createFakePublisher(connectors: readonly string[] = ["^mcp__fake_chat__"], agent: FakeAgent = { model: "haiku", effort: "low" }) {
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
