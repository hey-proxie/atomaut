import { PUBLISH_TITLE, PUBLISHING_TITLE } from "../runs/actions/publish-model.ts";
import { ActionIcon } from "../runs/icons.tsx";
import { runsHref } from "../shell/routes.ts";
import { RunIcon } from "./icons.tsx";
import { STATUS_WORD_TONE, statusWordOf, TERMINAL_TITLE, timesOf } from "./run-detail-model.ts";
import type { HeaderAction } from "./run-detail-model.types.ts";
import { drawnBoardOf } from "./run-detail-model/board.ts";
import type { ActionButtonOptions, BreadcrumbProps, HeaderControls, HeadTitleInputs, PublishButtonProps, RunHeaderProps } from "./RunHeader.types.ts";
import type { FollowClick } from "./use-stale-terminal.types.ts";
/**
 * "Runs / A11-183": the way back to the list, and the run's key.
 * @param props the crumb's inputs.
 * @param props.runKey the run's key, such as A11-183.
 */
export function Breadcrumb({ runKey }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb" className="crumbs">
      <a className="crumb-link" href={runsHref}>Runs</a>
      <span aria-hidden="true">/</span>
      <span className="crumb-key mono">{runKey}</span>
    </nav>
  );
}

/**
 * The header: the board's icon, the ticket's title, the status, the timing and when it started, and the buttons.
 * @param props the header's inputs.
 * @param props.entry the run shown.
 * @param props.queue the queue read.
 * @param props.board the board the run is on.
 * @param props.now the current time, which the timing is worked out from.
 * @param props.controls the header's buttons and what they do.
 */
export function RunHeader({ entry, queue, board, now, controls }: RunHeaderProps) {
  const { timing, started } = timesOf(entry, now);
  const drawn = drawnBoardOf(entry, queue, board);
  return (
    <div className="detail-head">
      <div className="run-head-icon"><RunIcon board={drawn} name={drawn === board ? undefined : statusWordOf(entry, queue)} /></div>
      {headTitleOf({ entry, queue, drawn, timing, started })}
      <Buttons {...controls} />
    </div>
  );
}

function headTitleOf({ entry, queue, drawn, timing, started }: HeadTitleInputs) {
  return (
    <div className="run-head-title">
      <h1 className="run-title-text">{entry.ticket.title || entry.ticket.key}</h1>
      {statusLineOf({ entry, queue, drawn, timing, started })}
    </div>
  );
}

function statusLineOf({ entry, queue, drawn, timing, started }: HeadTitleInputs) {
  return (
    <div className="run-head-line">
      <span className={`run-head-status ${STATUS_WORD_TONE[drawn]}`}>{statusWordOf(entry, queue)}</span>
      <span aria-hidden="true">·</span>
      <span>{timing}</span>
      <span aria-hidden="true">·</span>
      <span>{started}</span>
    </div>
  );
}

/**
 * The header's buttons: Publish first on a machine with a publisher, the run's one Talk to it when it is the terminal link, which carries the board's terminal mark, then each verb `runActions` returns, in its order as text.
 * @param controls the header's buttons and what they do.
 * @param controls.actions the run's verbs, in order.
 * @param controls.terminalHref the terminal link's address, or null when there is none.
 * @param controls.followTerminal opens the terminal link.
 * @param controls.busy whether a request is out.
 * @param controls.disabled whether the instance cannot be reached.
 * @param controls.onPress runs a verb.
 * @param controls.publish the Publish button, or null on a machine with no publisher.
 */
function Buttons({ actions, terminalHref, followTerminal, busy, disabled, onPress, publish }: HeaderControls) {
  const held = busy || disabled;
  return (
    <div className="run-buttons">
      {publish === null ? null : <PublishButton control={publish} held={held} />}
      {talkLinkOf(terminalHref, followTerminal)}
      {actions.map((action) => actionButtonOf(action, { held, onPress }))}
    </div>
  );
}

function talkLinkOf(terminalHref: string | null, followTerminal: FollowClick) {
  if (terminalHref === null) return null;
  return (
    <a className="ghost run-button" href={terminalHref} target="_blank" rel="noreferrer" title={TERMINAL_TITLE} onClick={followTerminal}>
      <ActionIcon verb="talk" />
      Talk to it
    </a>
  );
}

function actionButtonOf({ verb, label, title, tone }: HeaderAction, { held, onPress }: ActionButtonOptions) {
  return (
    <button key={verb} type="button" className={`ghost run-button run-button-${tone}`} title={title} disabled={held} onClick={() => onPress(verb)}>
      {label}
    </button>
  );
}

/**
 * Publish, which posts this run's pull requests to the channel and merges nothing: enabled while a person can publish the run, disabled while the publish run is already posting it.
 * @param props the Publish button's inputs.
 * @param props.control the Publish button's state and press.
 * @param props.held whether the header's buttons are held.
 */
function PublishButton({ control, held }: PublishButtonProps) {
  const isPosting = control.state === "publishing";
  return (
    <button type="button" className="ghost run-button run-button-publish" title={isPosting ? PUBLISHING_TITLE : PUBLISH_TITLE} disabled={held || isPosting} onClick={control.onPress}>
      Publish
    </button>
  );
}
