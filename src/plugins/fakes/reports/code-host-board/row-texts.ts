/** The reads of what happened since a time: the window of rows touched, the issues, the organization's comments and a row's labeled events. */

import type { FakeRowsWorld } from "../../code-host-rows.ts";
import type { Operations } from "../code-host-board.types.ts";
import { reachOf, rowsOf, updatedOf } from "./board-world.ts";

export function rowTextReadings(world: FakeRowsWorld): Pick<Operations, "windowRowsTextOf" | "issuesSinceOf" | "orgCommentsSinceOf" | "labeledEventsOfRow"> {
  return {
    windowRowsTextOf: windowRowsTextReading(world),
    issuesSinceOf: issuesSinceReading(world),
    orgCommentsSinceOf: orgCommentsSinceReading(world),
    labeledEventsOfRow: labeledEventsReading(world),
  };
}

function windowRowsTextReading(world: FakeRowsWorld): Operations["windowRowsTextOf"] {
  const reach = reachOf(world);
  return ({ repo, since }) => reach(repo) ?? rowsOf(world, repo).filter((row) => Date.parse(updatedOf(row)) >= Date.parse(since))
    .map((row) => `${JSON.stringify({ number: row.number, state: row.state, createdAt: row.createdAt, closedAt: row.closedAt, labels: row.labels.map((name) => ({ name })) })}\n`).join("");
}

function orgCommentsSinceReading(world: FakeRowsWorld): Operations["orgCommentsSinceOf"] {
  const reach = reachOf(world);
  return ({ repo, since, loginPrefix }) => reach(repo) ?? rowsOf(world, repo).flatMap((row) => row.comments.filter((c) => (c.author ?? "").startsWith(loginPrefix) && Date.parse(c.createdAt) >= Date.parse(since))
    .map((c) => ({ number: row.number, author: { login: c.author }, body: c.body, createdAt: c.createdAt, url: `https://github.com/${repo}/issues/${row.number}#issuecomment-${c.id}` })));
}

function issuesSinceReading(world: FakeRowsWorld): Operations["issuesSinceOf"] {
  const reach = reachOf(world);
  return ({ repo, since }) => reach(repo) ?? rowsOf(world, repo).filter((row) => Date.parse(updatedOf(row)) >= Date.parse(since))
    .map((row) => ({ number: row.number, state: row.state.toLowerCase(), author: row.openedBy ?? "", createdAt: row.createdAt, text: `${row.title}\n${row.body}` }));
}

function labeledEventsReading(world: FakeRowsWorld): Operations["labeledEventsOfRow"] {
  return ({ number }) => {
    const events = world.gate.events.get(number) ?? [];
    if (Error.isError(events)) throw events;
    return events.filter((event) => event.event === "labeled").map((event) => ({ number, label: event.label, actor: event.actor, createdAt: event.at }));
  };
}
