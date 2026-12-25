import { runChoiceLabel, safeHref } from "../../../src/ticket-mode/queue-view/board-view.ts";
import { pullsOf, type PullRef } from "../../../src/ticket-mode/board-view/view-types-and-filters.ts";
import type { RunStatus } from "../../../src/ticket-mode/board-view/view-types-and-filters.types.ts";
import { isPublishable, repositoryLabel, shownStatus } from "../../../src/ticket-mode/board-view/pull-status-and-notes.ts";
import type { QueueView, RunAction } from "../api/types.ts";
import { runHref } from "../shell/routes.ts";
import { actionsOf } from "./run-actions.ts";
import { ActionIcon, MessageIcon, PullIcon, StatusIcon, STATUS_TONE } from "./icons.tsx";
import { MESSAGE_TITLE } from "./publish-model.ts";
import { autoAnswerLineOf, ciLineOf, labelOf, noteOf, timingOf, tokensOf, type AutoAnswerLine as AutoAnswerView, type NoteContext, type RunEntry } from "./runs-model.ts";

/** The ticks of a machine with a publisher: the keys ticked for Publish, and the press that ticks or unticks one. */
export type Ticks = Readonly<{ picked: readonly string[]; toggle: (key: string) => void }>;

/** What a row needs of the page: the queue it is a row of, the machine's publisher, the time, and what the row's buttons do. */
export type RowContext = Readonly<{
  queue: QueueView;
  publisher: NoteContext["publisher"];
  now: number;
  busy: ReadonlySet<string>;
  /** True while the instance cannot be reached: the rows are the last known ones, and nothing on them is pressed. */
  disabled: boolean;
  press: (entry: RunEntry, verb: RunAction) => void;
  /** The tick column, drawn only on a machine with a publisher: null draws none, as the boards of a machine without one. */
  ticks: Ticks | null;
}>;

/**
 * The number a pull request's address ends in.
 * @param pull the pull request whose number is wanted
 */
const numberOf = (pull: PullRef): string => pull.url.split("/").pop() ?? "";

/**
 * One run: its status icon, its key and title (a link to Run detail), its status, repositories, model and tokens, its note, its CI line, its automatic answer, its pull requests and timing, and its buttons.
 * @param props the row's content
 * @param props.entry the run the row shows
 * @param props.context what the page gives the row: the queue, the publisher, the time, and what its buttons do
 */
export function RunRow({ entry, context }: Readonly<{ entry: RunEntry; context: RowContext }>) {
  const { key } = entry.ticket;
  const picked = context.ticks?.picked.includes(key) === true;
  return (
    <div className={picked ? "run-row run-row-picked" : "run-row"} id={`run-${key}`}>
      {context.ticks === null ? null : <Tick entry={entry} context={context} ticks={context.ticks} />}
      <RunContent entry={entry} context={context} />
    </div>
  );
}

function RunContent({ entry, context }: Readonly<{ entry: RunEntry; context: RowContext }>) {
  const status = shownStatus(entry, context.queue.publish, context.queue.entries);
  return (
    <>
      <div className="run-status"><StatusIcon status={status} /></div>
      <RunMain entry={entry} context={context} status={status} />
      <RunRight entry={entry} context={context} />
    </>
  );
}

/**
 * The reserved first column of a machine with a publisher: a tick box on a run that can be published, and nothing on any other, so the rows stay in line.
 * @param props the column's content
 * @param props.entry the run the tick box is for
 * @param props.context the row's context
 * @param props.ticks the page's ticks and the press that changes them
 */
function Tick({ entry, context, ticks }: Readonly<{ entry: RunEntry; context: RowContext; ticks: Ticks }>) {
  const { key } = entry.ticket;
  return (
    <div className="run-tick">
      {isPublishable(entry, context.queue.publish, context.queue.publishWhen) ? (
        <label className="tick">
          <input type="checkbox" checked={ticks.picked.includes(key)} disabled={context.disabled} onChange={() => ticks.toggle(key)} aria-label={`Select ${key} to publish`} />
        </label>
      ) : null}
    </div>
  );
}

function RunMain({ entry, context, status }: Readonly<{ entry: RunEntry; context: RowContext; status: RunStatus }>) {
  const note = noteOf(entry, { queue: context.queue, publisher: context.publisher, now: context.now });
  return (
    <div className="run-main">
      <RunTitle entry={entry} />
      <RunMeta entry={entry} status={status} />
      {note === null ? null : <div className="run-note clamp" title={note}>{note}</div>}
      <CiLine entry={entry} />
      <AutoAnswerLine entry={entry} />
    </div>
  );
}

function RunTitle({ entry }: Readonly<{ entry: RunEntry }>) {
  const { key, title } = entry.ticket;
  return (
    <a className="run-title" href={runHref(key)}>
      <span className="run-key">{key}</span>
      {title}
    </a>
  );
}

function RunMeta({ entry, status }: Readonly<{ entry: RunEntry; status: RunStatus }>) {
  return (
    <div className="run-meta">
      <span className={`run-state ${STATUS_TONE[status]}`}>{labelOf(status)}</span>
      <span aria-hidden="true">·</span>
      <span>{repositoryLabel(entry)}</span>
      <span aria-hidden="true">·</span>
      <span>{runChoiceLabel(entry)}</span>
      <RunTokens entry={entry} />
    </div>
  );
}

function RunTokens({ entry }: Readonly<{ entry: RunEntry }>) {
  const tokens = tokensOf(entry);
  return tokens === null ? null : (
    <>
      <span aria-hidden="true">·</span>
      <span className="run-tokens">{tokens}</span>
    </>
  );
}

/**
 * The run's automatic answer: what the answerer answered and how sure it was, or that a person overruled it, with each source it cites, linked when it has an http or https address. A person overrules it
 * through the board's answer route (`docs/answering-a-run.md`).
 * @param props the line's content
 * @param props.entry the run whose automatic answer is drawn
 */
function AutoAnswerLine({ entry }: Readonly<{ entry: RunEntry }>) {
  const line = autoAnswerLineOf(entry);
  if (line === null) return null;
  return (
    <div className={line.overruled ? "run-auto-answer is-overruled" : "run-auto-answer"}>
      {line.text}
      <AutoSources sources={line.sources} />
    </div>
  );
}

function AutoSources({ sources }: Readonly<{ sources: AutoAnswerView["sources"] }>) {
  return sources.length === 0 ? null : <> · from {sources.map(({ label, href }, at) => (
    <span key={label}>
      {at === 0 ? "" : ", "}
      {href === "" ? label : <a href={href} target="_blank" rel="noreferrer">{label}</a>}
    </span>
  ))}</>;
}

/**
 * The run's CI line: what its pushes cost, in the existing warn tone once the ticket is over its budget or the run is held for it.
 * @param props the line's content
 * @param props.entry the run whose CI line is drawn
 */
function CiLine({ entry }: Readonly<{ entry: RunEntry }>) {
  const line = ciLineOf(entry);
  if (line === null) return null;
  return <div className={line.tone === "warn" ? "run-ci tone-warn" : "run-ci"}>{line.text}</div>;
}

function RunRight({ entry, context }: Readonly<{ entry: RunEntry; context: RowContext }>) {
  return (
    <div className="run-right">
      <Timing entry={entry} now={context.now} />
      <Buttons entry={entry} context={context} />
    </div>
  );
}

/**
 * The row's second column: the pull requests, and the timing lines.
 * @param props the column's content
 * @param props.entry the run whose pull requests and timing are drawn
 * @param props.now the time the timing is counted from
 */
function Timing({ entry, now }: Readonly<{ entry: RunEntry; now: number }>) {
  const { timing, started } = timingOf(entry, now);
  return (
    <div className="run-side">
      <PullsRow entry={entry} />
      <span className="run-timing">{timing}</span>
      {started === null ? null : <span className="run-started">{started}</span>}
    </div>
  );
}

function PullsRow({ entry }: Readonly<{ entry: RunEntry }>) {
  const pulls = pullsOf(entry);
  return (
    <div className="run-pulls">
      {pulls.map((pull) => <PullPill key={pull.url} pull={pull} />)}
      <MessageLink entry={entry} />
    </div>
  );
}

/**
 * A pull request of the run: `#1836`, linking to GitHub. An address that is not http or https is drawn as text, never as a link.
 * @param props the pill's content
 * @param props.pull the pull request the pill shows
 */
function PullPill({ pull }: Readonly<{ pull: PullRef }>) {
  const href = safeHref(pull.url);
  const label = `#${numberOf(pull)}`;
  const title = `Open ${pull.repo ?? "the pull request"} ${label} on GitHub`;
  return href === "" ? (
    <span className="pr-pill" title={title}><PullIcon />{label}</span>
  ) : (
    <PullLink href={href} pull={pull} label={label} title={title} />
  );
}

function PullLink({ href, pull, label, title }: Readonly<{ href: string; pull: PullRef; label: string; title: string }>) {
  return (
    <a className="pr-pill" href={href} target="_blank" rel="noreferrer" title={title}>
      <PullIcon />
      {label}
      {pull.repo === undefined ? null : <span className="visually-hidden"> {pull.repo}</span>}
    </a>
  );
}

/**
 * The link to the Slack message a publish run posted, beside the pull requests; none for a run that has no message, or whose address is not http or https.
 * @param props the link's content
 * @param props.entry the run whose message is linked
 */
function MessageLink({ entry }: Readonly<{ entry: RunEntry }>) {
  const href = safeHref(entry.published?.link ?? "");
  if (href === "") return null;
  return (
    <a className="pr-pill" href={href} target="_blank" rel="noreferrer" title={MESSAGE_TITLE}>
      <MessageIcon />
      <span className="visually-hidden">Slack message</span>
    </a>
  );
}

/**
 * The run's buttons: exactly the verbs `runActions` returns, in its order, as icon buttons. They wait while the row's request is out.
 * @param props the buttons' content
 * @param props.entry the run whose buttons are drawn
 * @param props.context the row's context
 */
function Buttons({ entry, context }: Readonly<{ entry: RunEntry; context: RowContext }>) {
  const held = context.busy.has(entry.ticket.key);
  return (
    <div className="run-actions">
      {actionsOf(entry, context.queue).map(({ verb, name, title }) => (
        <button key={verb} type="button" className={`icon-button action-${verb}`} aria-label={name} title={title} disabled={held || context.disabled} onClick={() => context.press(entry, verb)}>
          <ActionIcon verb={verb} />
        </button>
      ))}
    </div>
  );
}
