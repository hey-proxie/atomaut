import { requestActions, walkActions } from "./answers.ts";
import type { Context, RequestRowsOf } from "./brief-source.test.support.types.ts";
import { requestEvent } from "./sources/requests.ts";
import type { RequestRow } from "./sources/requests.types.ts";
import { requestKey } from "./sources/requests/request-key.ts";
import type { Source } from "./watch.types.ts";
import { walkPosition } from "./watch/walk.ts";

/**
 * A source that asks the chairman about each row `rowsOf` returns this tick; a row whose brief is refused sends nothing and is noted.
 * The listener still answers a request message it is shown, so the tests of that answering side need the first message sent.
 * @param repository the repository the requests belong to
 * @param rowsOf returns the request rows to ask about this tick
 */
export function briefSource(repository: string, rowsOf: RequestRowsOf): Source {
  return {
    name: "requests",
    async observe({ now, history }) {
      const rows = await rowsOf();
      const briefs = rows.map((row) => briefOf(row, { repo: repository, now, history }));
      return { events: briefs.flatMap((brief) => brief.events), notes: briefs.flatMap((brief) => brief.notes) };
    },
  };
}

function briefOf(row: RequestRow, { repo, now, history }: Context) {
  const key = requestKey(repo, row.number);
  const { event, options, walk, act, problem } = requestEvent({ repo, row, now, position: walkPosition(history, key) });
  const notes = problem === null ? [] : [{ key, reason: problem }];
  if (event === null) return { notes, events: [] };
  const actions = walk === null ? requestActions(options, act) : walkActions();
  return { notes, events: [actions.length === 0 ? event : { ...event, actions }] };
}
