import type { CheckRow } from "./after-merge-check-rows.types.ts";
import type { AfterMergeChecksProps } from "./AfterMergeChecks.types.ts";
/**
 * "After-merge checks": the ticket's checks of every runner, since the org verifies its own work and the board's list shows a person only their own. Each is its line, who runs it (the board, a verifier run or a person),
 * where it stands and what is known of it: what the board watches and until when, why it was handed to an agent, or the evidence it closed with and who closed it. Drawn only while the ticket has checks.
 * @param props the section's props
 * @param props.rows the checks to draw
 * @param props.unreadable the sentence shown instead when the checks could not be read
 */
export function AfterMergeChecks({ rows, unreadable }: AfterMergeChecksProps) {
  if (unreadable !== undefined) return <div role="alert" className="pulls-none">{unreadable}</div>;
  if (rows.length === 0) return null;
  return (
    <section aria-labelledby="h-checks" className="detail-section">
      <h2 id="h-checks" className="detail-heading">After-merge checks <span className="detail-heading-note">· the org verifies its own work</span></h2>
      <div className="pulls">
        {rows.map((row) => <CheckLine key={row.id} {...row} />)}
      </div>
    </section>
  );
}

function CheckLine({ id, line, runner, state, tone, detail }: CheckRow) {
  return (
    <div className="pull-row check-row">
      <span className="pull-label mono">{id}</span>
      <span className="pull-detail">
        {line}
        <span className="check-meta">{`Runs it: ${runner}${detail === "" ? "" : ` · ${detail}`}`}</span>
      </span>
      <span className={`pull-state pull-${tone}`}>{state}</span>
    </div>
  );
}
