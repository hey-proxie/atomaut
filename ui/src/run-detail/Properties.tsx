import { safeHref } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { RunEntry } from "../runs/index.types.ts";
import type { PropertiesProps, TicketLinkProps } from "./Properties.types.ts";
import type { Properties as PropertiesView } from "./run-detail-model/properties.types.ts";
/**
 * "Properties": the ticket, repositories, model and plan, then the worker, tokens and version, each only when the run has one.
 * @param props the run and the values to show
 * @param props.entry the run the panel describes
 * @param props.values the values the panel shows
 */
export function Properties({ entry, values }: PropertiesProps) {
  return (
    <aside aria-label="Run properties" className="props">
      <div className="props-head">Properties</div>
      {propertyListOf(entry, values)}
    </aside>
  );
}

function propertyListOf(entry: RunEntry, values: PropertiesView) {
  return (
    <dl className="props-list">
      {ticketAndReposRowsOf(entry, values)}
      {modelAndPlanRowsOf(values)}
      {workerRowOf(values.worker)}
      {tokensRowOf(values.tokens)}
      {versionRowOf(values.version)}
    </dl>
  );
}

function ticketAndReposRowsOf(entry: RunEntry, values: PropertiesView) {
  return (
    <>
      <dt>Ticket</dt>
      <dd><TicketLink entry={entry} /></dd>
      <dt>Repositories</dt>
      <dd>{values.repos}</dd>
    </>
  );
}

function modelAndPlanRowsOf(values: PropertiesView) {
  return (
    <>
      <dt>Model</dt>
      <dd>{values.model}</dd>
      <dt>Plan</dt>
      <dd>{values.plan}</dd>
    </>
  );
}

function workerRowOf(worker: PropertiesView["worker"]) {
  if (worker === null) return null;
  return (
    <>
      <dt>Worker</dt>
      <dd className="mono"><span className="prop-key">{worker}</span></dd>
    </>
  );
}

function tokensRowOf(tokens: PropertiesView["tokens"]) {
  if (tokens === null) return null;
  return (
    <>
      <dt>Tokens</dt>
      <dd className="prop-tokens">{tokens}</dd>
    </>
  );
}

function versionRowOf(version: PropertiesView["version"]) {
  if (version === null) return null;
  return (
    <>
      <dt>Version</dt>
      <dd>{version}</dd>
    </>
  );
}

/**
 * The ticket's key, linking to the tracker when the queue sends an address that is safe to follow.
 * @param props the run whose ticket is linked
 * @param props.entry the run, with its ticket
 */
function TicketLink({ entry }: TicketLinkProps) {
  const href = safeHref(entry.ticket.url);
  return href === "" ? <span className="mono prop-key">{entry.ticket.key}</span> : <a className="link mono prop-key" href={href} target="_blank" rel="noreferrer">{entry.ticket.key}</a>;
}
