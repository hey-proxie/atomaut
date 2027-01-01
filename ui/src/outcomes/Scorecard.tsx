import { useMemo, useState } from "react";

import { MAX_DAYS } from "../../../src/ticket-mode/retro-figures/reach.ts";
import { usePoll } from "../api/use-poll.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { windowText } from "./outcomes-model.ts";
import type { RepositoryPickerProps, ScorecardAttemptProps, ScorecardBodyProps, ScorecardFailedProps, ScorecardPeriodProps, ScorecardReadProps, ScorecardRowProps, ScorecardTableProps, ScorecardValueProps, ScorecardViewProps } from "./Scorecard.types.ts";
import { ALL_REPOSITORIES, figuresFor, isNoneFinished, rowOf, scorecardAsk } from "./scorecard-model.ts";

const HEADINGS = ["Measure", "Value", "Out of", "Change", "Note"];

/**
 * The Scorecard section of the Outcomes page (HEY-636): each figure of `/api/retro` for the page's period, beside the period before. Every word of it is on the page, so nothing needs a hover.
 * Its read is its own: a failure stays in this section. It is not polled once it has answered, since the instance asks the code host for it.
 */
export function Scorecard() {
  const [attempt, setAttempt] = useState(0);
  return (
    <section className="outcomes-section scorecard" aria-labelledby="scorecard-title">
      <h2 className="outcomes-section-title" id="scorecard-title">Scorecard</h2>
      <ScorecardAttempt key={attempt} onRetry={() => setAttempt(attempt + 1)} />
    </section>
  );
}

/** One go at the read, its period worked out as it begins: Try again, through `onRetry`, starts another, which shows it is reading and asks for the period as it then stands. */
function ScorecardAttempt({ onRetry }: ScorecardAttemptProps) {
  const asked = useMemo(() => scorecardAsk(globalThis.location?.search ?? "", Date.now()), []);
  if (asked.query === null) return <p className="outcomes-section-words">{asked.why}</p>;
  return <ScorecardRead query={asked.query} isShortened={asked.isShortened} onRetry={onRetry} />;
}

function ScorecardRead({ query, isShortened, onRetry }: ScorecardReadProps) {
  const { client, connection, connectionsReady } = useShell();
  const read = useMemo(() => client.retro(query), [client, query]);
  const view = usePoll(read, { connection, enabled: connectionsReady, repeat: false, keep: false, isEmpty: () => false });
  return <ScorecardView view={view} isShortened={isShortened} onRetry={onRetry} />;
}

function ScorecardView({ view: { state, data, refusal }, isShortened, onRetry }: ScorecardViewProps) {
  if (state === "loading") return <p role="status" className="outcomes-section-words scorecard-reading">Reading the scorecard…</p>;
  if (state !== "ready" || data?.scorecard === undefined) return <ScorecardFailed refusal={refusal} onRetry={onRetry} />;
  return <ScorecardBody scorecard={data.scorecard} since={data.since} until={data.until} isShortened={isShortened} />;
}

function ScorecardFailed({ refusal, onRetry }: ScorecardFailedProps) {
  return (
    <div role="alert" className="alert-banner">
      <div className="alert-banner-text">The scorecard could not be read. {refusal ?? "The instance answered with none."}</div>
      <div className="alert-banner-actions">
        <button type="button" className="alert-button" onClick={onRetry}>Try again</button>
      </div>
    </div>
  );
}

function ScorecardBody({ scorecard, since, until, isShortened }: ScorecardBodyProps) {
  const [repository, setRepository] = useState(ALL_REPOSITORIES);
  const figures = figuresFor(scorecard, repository);
  return (
    <>
      <ScorecardPeriod since={since} until={until} isShortened={isShortened} />
      <RepositoryPicker scorecard={scorecard} chosen={repository} onChoose={setRepository} />
      {isNoneFinished(figures) ? <p className="scorecard-none">No finished tickets in this period</p> : null}
      <ScorecardTable figures={figures} />
    </>
  );
}

function ScorecardPeriod({ since, until, isShortened }: ScorecardPeriodProps) {
  return (
    <p className="outcomes-section-words">
      {windowText({ from: since, to: until })}, beside the period of the same length before it.
      {isShortened ? ` The scorecard reaches ${MAX_DAYS} days back, so it covers less than the page's period.` : ""}
    </p>
  );
}

function RepositoryPicker({ scorecard, chosen, onChoose }: RepositoryPickerProps) {
  return (
    <label className="scorecard-picker">
      Repository
      <select value={chosen} onChange={(event) => onChoose(event.target.value)}>
        <option value={ALL_REPOSITORIES}>All repositories</option>
        {scorecard.repositories.map(({ repository }) => <option key={repository} value={repository}>{repository}</option>)}
      </select>
    </label>
  );
}

function ScorecardTable({ figures }: ScorecardTableProps) {
  return (
    <div className="outcomes-scroll">
      <table className="outcomes-table scorecard-table">
        <ScorecardHead />
        <tbody>
          {figures.map((figure) => <ScorecardLine key={figure.name} figure={figure} />)}
        </tbody>
      </table>
    </div>
  );
}

function ScorecardHead() {
  return (
    <thead>
      <tr>
        {HEADINGS.map((heading) => <th key={heading} scope="col">{heading}</th>)}
      </tr>
    </thead>
  );
}

function ScorecardLine({ figure }: ScorecardRowProps) {
  const row = rowOf(figure);
  return (
    <tr>
      <th scope="row">{row.name}</th>
      <ScorecardValue value={row.value} isEstimate={row.isEstimate} />
      <td>{row.outOf}</td>
      <td>{row.change}</td>
      <td className="scorecard-note">{row.notes.map((note) => <div key={note}>{note}</div>)}</td>
    </tr>
  );
}

function ScorecardValue({ value, isEstimate }: ScorecardValueProps) {
  return (
    <td>
      {value}
      {isEstimate ? <span className="scorecard-estimate"> estimate</span> : null}
    </td>
  );
}
