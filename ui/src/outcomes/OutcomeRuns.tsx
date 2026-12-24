import { safeHref } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { OutcomeRunView, OutcomesView } from "../api/types.ts";
import { runHref } from "../shell/routes.ts";
import { chosenRuns, dollarsFull, dollarsText, firstPassText, runsHeading, type Choice } from "./outcomes-model.ts";

const endedText = (at: number): string => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * The number a pull request's address ends in, as `#<n>`.
 * @param url the pull request's address
 */
const pullText = (url: string): string => `#${url.split("/").pop() ?? ""}`;

/**
 * The runs behind the figure chosen, or every run of the window, each linking to its own page. "Show every run" undoes a choice.
 * @param props the window's outcomes, the figure chosen and the way to clear it
 * @param props.view the outcomes the runs are listed from
 * @param props.choice the figure whose runs are listed, or null for every run
 * @param props.onClear undoes the choice
 */
export function OutcomeRuns({ view, choice, onClear }: Readonly<{ view: OutcomesView; choice: Choice | null; onClear: () => void }>) {
  const runs = chosenRuns(view, choice);
  return (
    <section className="outcomes-section" aria-labelledby="outcomes-runs">
      <RunsHead count={`${runs.length} of ${view.runs.length}`} choice={choice} onClear={onClear} />
      <RunsTable view={view} runs={runs} />
    </section>
  );
}

function RunsHead({ count, choice, onClear }: Readonly<{ count: string; choice: Choice | null; onClear: () => void }>) {
  return (
    <div className="outcomes-runs-head">
      <h2 className="outcomes-section-title" id="outcomes-runs">{runsHeading(choice)}</h2>
      <span className="page-count" role="status">{count}</span>
      {choice === null ? null : <button type="button" className="outcomes-link" onClick={onClear}>Show every run</button>}
    </div>
  );
}

function RunsTable({ view, runs }: Readonly<{ view: OutcomesView; runs: readonly OutcomeRunView[] }>) {
  return (
    <div className="outcomes-scroll">
      <table className="outcomes-table outcomes-runs">
        <RunsColumns />
        <tbody>
          {runs.map((run) => <RunLine key={run.run} run={run} pricedAt={view.pricedAt} />)}
        </tbody>
      </table>
    </div>
  );
}

function RunsColumns() {
  return (
    <thead>
      <tr>
        <th scope="col">Run</th><th scope="col">Ended</th><th scope="col">Model / effort</th><th scope="col">Repository</th><th scope="col" className="outcomes-number">Rounds</th>
        <th scope="col">Pull requests</th><th scope="col" className="outcomes-number">Cost</th><th scope="col">First pass</th><th scope="col" className="outcomes-number">Needs you</th><th scope="col">Final</th>
      </tr>
    </thead>
  );
}

/**
 * One run: its ticket, which opens the run's page, and its figures.
 * @param props the run and the time its cost is priced at
 * @param props.run the run to draw
 * @param props.pricedAt when the costs were priced
 */
function RunLine({ run, pricedAt }: Readonly<{ run: OutcomeRunView; pricedAt: string }>) {
  return (
    <tr>
      <th scope="row"><a className="outcomes-run" href={runHref(run.ticket)} title={run.run}>{run.ticket}</a></th>
      <td>{endedText(run.at)}</td>
      <td>{`${run.model}/${run.effort}`}</td>
      <td>{run.repos.join(", ") || "—"}</td>
      <td className="outcomes-number">{run.rounds}</td>
      <RunFigureCells run={run} pricedAt={pricedAt} />
    </tr>
  );
}

function RunFigureCells({ run, pricedAt }: Readonly<{ run: OutcomeRunView; pricedAt: string }>) {
  return (
    <>
      <td>{run.prs.length === 0 ? "—" : run.prs.map((url) => <a key={url} className="outcomes-pull" href={safeHref(url)} target="_blank" rel="noreferrer">{pullText(url)}</a>)}</td>
      <td className="outcomes-number" title={dollarsFull(run.cost, pricedAt)}>{dollarsText(run.cost)}</td>
      <td>{firstPassText(run.firstPass)}</td>
      <td className="outcomes-number">{run.needsYou}</td>
      <td>{run.final}</td>
    </>
  );
}
