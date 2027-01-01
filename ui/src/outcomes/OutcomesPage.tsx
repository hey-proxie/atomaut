import { useMemo, useState } from "react";

import { usePoll } from "../api/use-poll.ts";
import { EmptyState } from "../lifecycle/EmptyState.tsx";
import { Lifecycle } from "../lifecycle/Lifecycle.tsx";
import { ListSkeleton, SkeletonBlock } from "../lifecycle/Skeleton.tsx";
import { outcomesHref } from "../shell/routes.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { OutcomeRuns } from "./OutcomeRuns.tsx";
import { countText, isSameChoice, outcomesQueryOf, TABLES, weekAfter, weekBefore, windowQuery, windowText } from "./outcomes-model.ts";
import type { Choice } from "./outcomes-model.types.ts";
import type { HeaderProps, LoadedProps, OutcomesLifecycleProps, OutcomesTitleProps, WindowNavProps } from "./OutcomesPage.types.ts";
import { OutcomeTable } from "./OutcomeTable.tsx";
import { Scorecard } from "./Scorecard.tsx";

/**
 * The Outcomes page (A11-430): what the runs of a window cost and how they went, by model and effort, by repository and by label, from `/api/outcomes`, under the scorecard of the period (`Scorecard.tsx`). The window is the page's own `?from=&to=`,
 * passed on to the instance, or the last seven days. A log or price table the instance cannot read is its sentence in the shared banner, never an empty week.
 * Only the default week is kept in the tab, since each chosen week is its own address and keeping every week a person steps through would fill the tab's storage.
 */
export function OutcomesPage() {
  const { outcomes, connection } = useOutcomes();
  return (
    <>
      <Header view={outcomes.data} loading={outcomes.state === "loading"} />
      {outcomes.state === "loading" ? null : <Scorecard />}
      <OutcomesLifecycle outcomes={outcomes} connection={connection} />
    </>
  );
}

/** The page's own read of the window its address names, and the name of the connection it is read over. */
function useOutcomes() {
  const { client, connection, connectionsReady } = useShell();
  const query = useMemo(() => outcomesQueryOf(globalThis.location?.search ?? ""), []);
  const read = useMemo(() => client.outcomes(query), [client, query]);
  const outcomes = usePoll(read, { connection, enabled: connectionsReady, keep: query === "", isEmpty: (view) => view.runs.length === 0 });
  return { outcomes, connection: connection?.name ?? "" };
}

function OutcomesLifecycle({ outcomes, connection }: OutcomesLifecycleProps) {
  return (
    <Lifecycle
      view={outcomes}
      skeleton={<ListSkeleton label="Loading outcomes" rows={4} />}
      empty={<EmptyState title="No finished runs in this window" text="A run's outcome record is written each time one of its rounds ends. Choose another week, or come back once a run has finished." />}
      connection={connection}
    >
      {(view) => <Loaded view={view} />}
    </Lifecycle>
  );
}

/**
 * The tables and, under them, the runs of the figure chosen. Choosing the figure that is chosen again goes back to every run.
 * @param props what the page shows
 * @param props.view the outcomes the instance answered with
 */
function Loaded({ view }: LoadedProps) {
  const [choice, setChoice] = useState<Choice | null>(null);
  const choose = (next: Choice) => setChoice((before) => (isSameChoice(before, next) ? null : next));
  return (
    <div className="outcomes">
      <p className="outcomes-priced">Dollar figures are {view.pricedAt}: the prices <code>tickets.prices</code> in the host file names, or the published ones when it names none.</p>
      {TABLES.map((table) => <OutcomeTable key={table.field} view={view} table={table} choice={choice} onChoose={choose} />)}
      <OutcomeRuns view={view} choice={choice} onClear={() => setChoice(null)} />
    </div>
  );
}

/**
 * The heading, the count line, and the window with the weeks either side of it, once a read has said which window it is.
 * @param props what the heading shows
 * @param props.view the outcomes read, or null before a read has answered
 * @param props.loading true while the outcomes are read
 */
function Header({ view, loading }: HeaderProps) {
  const after = view === null ? null : weekAfter(view.window, Date.now());
  return (
    <div className="page-header outcomes-header">
      <OutcomesTitle view={view} loading={loading} />
      {view === null ? null : <WindowNav view={view} after={after} />}
    </div>
  );
}

function OutcomesTitle({ view, loading }: OutcomesTitleProps) {
  return (
    <div className="page-header-title">
      <h1 className="page-heading">Outcomes</h1>
      {view === null ? (loading ? <SkeletonBlock shape="count" /> : null) : <span className="page-count">{countText(view)}</span>}
    </div>
  );
}

function WindowNav({ view, after }: WindowNavProps) {
  return (
    <nav aria-label="Window" className="outcomes-window">
      <a className="outcomes-step" href={`${outcomesHref}${windowQuery(weekBefore(view.window))}`}>Previous week</a>
      <span className="outcomes-window-text">{windowText(view.window)}</span>
      {after === null ? null : <a className="outcomes-step" href={`${outcomesHref}${windowQuery(after)}`}>Next week</a>}
    </nav>
  );
}
