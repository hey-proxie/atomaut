import { safeHref } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { Disclosures, Proposal, TicketChange } from "./run-detail-model.ts";

const saysNothing = ({ changed, learns, proposal, noted }: Disclosures): boolean => changed === null && learns.length === 0 && proposal === null && noted.length === 0;

/**
 * What `ui.html` shows of a run that the callout does not: what changed in its ticket, what it learns from, the proposed edit's text and the whole of its note, each a disclosure in the boards'
 * style, closed to start with. A run with none of them draws nothing.
 * @param props the component's inputs
 * @param props.disclosures what the run shows beyond its callout: the ticket's change, what it learns from, the proposed edit and the note
 */
export function RunDisclosures({ disclosures }: Readonly<{ disclosures: Disclosures }>) {
  const { changed, learns, proposal, noted } = disclosures;
  if (saysNothing(disclosures)) return null;
  return (
    <section aria-label="More about this run" className="disclosures">
      {changed === null ? null : <Changed change={changed} />}
      {learns.length === 0 ? null : <Learns links={learns} />}
      {proposal === null ? null : <ProposedEdit proposal={proposal} />}
      {noted.length === 0 ? null : <Noted lines={noted} />}
    </section>
  );
}

/**
 * Every line of the run's note, whole.
 * @param props the component's inputs
 * @param props.lines the run's note, one entry per line
 */
function Noted({ lines }: Readonly<{ lines: readonly string[] }>) {
  return (
    <details className="disclosure">
      <summary className="disclosure-summary"><span className="disclosure-title">Everything this run noted</span></summary>
      <ul className="disclosure-body disclosure-list">
        {lines.map((line, index) => <li key={`${index}-${line}`}>{line}</li>)}
      </ul>
    </details>
  );
}

/** The worker's proposed edit to its ticket: the text the ticket has now, and the text it would have. Apply edit and Discard edit are the header's.
 * @param props the component's inputs
 * @param props.proposal the proposed edit: its summary, the text now and the text proposed
 */
function ProposedEdit({ proposal }: Readonly<{ proposal: Proposal }>) {
  return (
    <details className="disclosure">
      <summary className="disclosure-summary"><span className="disclosure-title">{proposal.summary}</span></summary>
      <div className="disclosure-body">
        <EditText label="Now" text={proposal.now} />
        <EditText label="Proposed" text={proposal.proposed} />
      </div>
    </details>
  );
}

/**
 * One side of a proposed edit: its label, then its text, whole.
 * @param props the component's inputs
 * @param props.label the side's name, as the disclosure shows it
 * @param props.text the ticket text of that side
 */
function EditText({ label, text }: Readonly<{ label: string; text: string }>) {
  return (
    <>
      <div className="disclosure-label">{label}</div>
      <pre className="disclosure-text">{text}</pre>
    </>
  );
}

/**
 * The pull requests of its blockers that a queued run's planner learns from, each linked.
 * @param props the component's inputs
 * @param props.links the pull requests, each with its text and its address
 */
function Learns({ links }: Readonly<{ links: Disclosures["learns"] }>) {
  return (
    <p className="disclosure-line">
      learns from{" "}
      {links.map((link, index) => <LearnsLink key={link.url} link={link} index={index} />)}
    </p>
  );
}

/**
 * One pull request of the learns line, linked when its address is safe.
 * @param props the component's inputs
 * @param props.link the pull request, with its text and its address
 * @param props.index the link's place in the line; the first has no separator before it
 */
function LearnsLink({ link, index }: Readonly<{ link: Disclosures["learns"][number]; index: number }>) {
  const { text, url } = link;
  const href = safeHref(url);
  return (
    <span>
      {index === 0 ? "" : ", "}
      {href === "" ? text : <a className="link" href={href} target="_blank" rel="noreferrer">{text}</a>}
    </span>
  );
}

/** What changed in the ticket's description, as a line diff: the old lines struck, the new ones added. The text is drawn as text, never as markup.
 * @param props the component's inputs
 * @param props.change the ticket's change: its heading, its summary and its diff lines
 */
function Changed({ change }: Readonly<{ change: TicketChange }>) {
  return (
    <details className="disclosure">
      <summary className="disclosure-summary"><span className="disclosure-title">{change.heading}</span><span className="disclosure-note">{change.summary}</span></summary>
      <pre className="disclosure-body disclosure-diff" tabIndex={0}>
        {change.lines.map((line, index) => <DiffLine key={index} line={line} />)}
      </pre>
    </details>
  );
}

/**
 * One line of the diff: removed lines struck, added lines inserted, the rest plain.
 * @param props the component's inputs
 * @param props.line the diff line, its kind and its text
 */
function DiffLine({ line }: Readonly<{ line: TicketChange["lines"][number] }>) {
  const { kind, text } = line;
  const shown = text === "" ? " " : text;
  if (kind === "removed") return <del>{shown}</del>;
  return kind === "added" ? <ins>{shown}</ins> : <span className="diff-same">{shown}</span>;
}
