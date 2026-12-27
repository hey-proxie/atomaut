/** A reporter of `node --test` that writes each test's end as one JSON line, for `judge.ts`. */
import type { TestEvent } from "./judge.types.ts";
import type { RunnerEvent } from "./reporter.types.ts";

export default async function* report(events: AsyncIterable<RunnerEvent>): AsyncGenerator<string> {
  for await (const event of events) yield* lineOf(event);
}

function lineOf({ type: outcome, data }: RunnerEvent): string[] {
  if (outcome !== "test:pass" && outcome !== "test:fail") return [];
  const { name = "", nesting = 0, skip, todo, details } = data;
  const event: TestEvent = { outcome, name, nesting, skip, todo, type: details?.type };
  return [`${JSON.stringify(event)}\n`];
}
