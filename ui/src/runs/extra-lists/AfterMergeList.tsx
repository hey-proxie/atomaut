import { useState } from "react";

import { ageOf } from "../../../../src/ticket-mode/after-merge/checks/standing.ts";
import { parkDays } from "../../../../src/ticket-mode/after-merge/due/park.ts";
import { safeHref } from "../../../../src/ticket-mode/queue-view/board-view.ts";
import type { CheckResult } from "../../api/types.ts";
import { manualOptionsOf } from "../../new-ticket/new-ticket-model.ts";
import { NewTicketDialog } from "../../new-ticket/NewTicketDialog.tsx";
import { useNewTicketRequest } from "../../new-ticket/use-new-ticket-request.ts";
import { useShell } from "../../shell/ShellProvider.tsx";
import { CLOSES, EVIDENCE_CHARS, isParkable, isParkDay, isSendable, needsYouOf, openMeta, useAfterMergeActions } from "./after-merge-actions.ts";
import type { AfterMergeListProps, AfterMergeRowsProps, AskedFieldProps, CheckNowProps, CloseActionsProps, CloseButtonsProps, CloseFieldProps, CloseInputProps, CloseSend, FailedActionsProps, FailedNotesProps, FollowUpDialogProps, Post, RowProps, TitleProps, UntilInputProps } from "./AfterMergeList.types.ts";
import { ExtraGroup, GroupHeading } from "./ExtraGroup.tsx";
/**
 * The open After-merge checks, oldest first, as `GET /api/queue` lists them: "Needs you" over the checks that wait on the person for an escalation item, then "Failed: follow-up?" over the failed checks
 * whose follow-up is undecided, then every other open check, then "Watching" over the parked ones, each with who runs it, its runner and its age. A group with no rows is not drawn. A row leaves when its check is closed, not with its run. Not drawn when
 * there are none.
 * @param props the list's settings
 * @param props.checks the checks to draw, oldest first
 * @param props.disabled whether the rows' buttons are disabled
 */
export function AfterMergeList({ checks, disabled }: AfterMergeListProps) {
  const actions = useAfterMergeActions();
  if (checks.length === 0) return null;
  const row = { now: Date.now(), disabled, actions };
  return (
    <ExtraGroup label="After-merge checks" count={checks.length}>
      <AfterMergeRows checks={checks} row={row} />
    </ExtraGroup>
  );
}

function AfterMergeRows({ checks, row }: AfterMergeRowsProps) {
  const failed = checks.filter((check) => check.state === "failed");
  return (
    <>
      <NeedsYouRows checks={checks} row={row} />
      {failed.length === 0 ? null : <GroupHeading label="Failed: follow-up?" />}
      {failed.map((check) => <FailedRow key={check.id} check={check} {...row} />)}
      {checks.filter((check) => check.state === "open" && needsYouOf(check) === null && check.parked === undefined).map((check) => <OpenRow key={check.id} check={check} {...row} />)}
      <WatchingRows checks={checks} row={row} />
    </>
  );
}

function NeedsYouRows({ checks, row }: AfterMergeRowsProps) {
  const needsYou = checks.filter((check) => check.state === "open" && needsYouOf(check) !== null);
  return (
    <>
      {needsYou.length === 0 ? null : <GroupHeading label="Needs you" />}
      {needsYou.map((check) => <OpenRow key={check.id} check={check} {...row} />)}
    </>
  );
}

function WatchingRows({ checks, row }: AfterMergeRowsProps) {
  const parked = checks.filter((check) => check.parked !== undefined);
  return (
    <>
      {parked.length === 0 ? null : <GroupHeading label="Watching" />}
      {parked.map((check) => <OpenRow key={check.id} check={check} {...row} />)}
    </>
  );
}

/**
 * A failed check whose follow-up is undecided: what was seen, "File a follow-up" (the New ticket dialog, pre-filled) and "No follow-up". The writer request is recorded once the board queued it.
 * @param props the row's settings
 * @param props.check the failed check
 * @param props.now the current time in milliseconds, for the check's age
 * @param props.disabled whether the buttons are disabled
 * @param props.actions the posts that decide the check's follow-up
 */
function FailedRow({ check, now, disabled, actions }: RowProps) {
  const [filing, setFiling] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const decide = async (writer: string | null) => setRefusal(await actions.decide(check.id, writer));
  return (
    <div className="runs-extra-row">
      <FailedHead check={check} now={now} />
      <FailedActions disabled={disabled} onFile={() => setFiling(true)} onNoFollowUp={() => void decide(null)} />
      <FailedNotes check={check} refusal={refusal} filing={filing} onQueued={(run) => void decide(run)} onClose={() => setFiling(false)} />
    </div>
  );
}

function FailedHead({ check, now }: CheckNowProps) {
  return (
    <>
      <Title check={check} />
      <div className="run-meta">Failed: {check.result} · {ageOf(check.listedAt, now)}</div>
    </>
  );
}

function FailedActions({ disabled, onFile, onNoFollowUp }: FailedActionsProps) {
  const { config } = useShell();
  const isWrites = config?.writer === true;
  return (
    <div className="after-merge-actions">
      <button type="button" className="ghost ghost-small" disabled={disabled || !isWrites} title={isWrites ? "" : "This machine names no ticket writer (tickets.writer)"} onClick={onFile}>File a follow-up</button>
      <button type="button" className="ghost ghost-small" disabled={disabled} onClick={onNoFollowUp}>No follow-up</button>
    </div>
  );
}

function FailedNotes({ check, refusal, filing, onQueued, onClose }: FailedNotesProps) {
  const { config } = useShell();
  return (
    <>
      {refusal === null ? null : <div role="alert" className="run-meta after-merge-refused">{refusal}</div>}
      {filing && config !== null ? <FollowUpDialog check={check} config={config} onQueued={onQueued} onClose={onClose} /> : null}
    </>
  );
}

/**
 * A row's ticket, linked to the tracker when it has an address, and its line.
 * @param props the row's settings
 * @param props.check the check whose ticket and line are drawn
 */
function Title({ check }: TitleProps) {
  const href = check.url === null ? "" : safeHref(check.url);
  return (
    <div className="run-title">
      {href === "" ? <span className="run-key">{check.key}</span> : <a className="run-key" href={href} target="_blank" rel="noreferrer">{check.key}</a>}
      {check.line}
    </div>
  );
}

/**
 * The New ticket dialog, pre-filled with a failed check's follow-up request; `onQueued` is told the writer request once the board queued it.
 * @param props the dialog's settings
 * @param props.check the failed check whose follow-up is filed
 * @param props.config the machine's ticket settings
 * @param props.onQueued is told the run the board queued for the follow-up
 * @param props.onClose closes the dialog
 */
function FollowUpDialog({ check, config, onQueued, onClose }: FollowUpDialogProps) {
  const { allTickets, unreachable, connection } = useShell();
  const request = useNewTicketRequest((view) => {
    const run = view.runs.at(-1);
    onClose();
    if (run !== undefined) onQueued(run.id);
  }, check.followUpText ?? "");
  return <NewTicketDialog request={request} config={config} paused={unreachable === null ? null : (connection?.name ?? "")} options={manualOptionsOf(config, allTickets)} onClose={onClose} />;
}

/**
 * An open check: who runs it, the runner the board sends it to, its age, the escalation item it needs the person for, whether it is overdue, and Passed, Failed, Superseded and, on a row that waits on the person or is parked, Later, each opening the row's field.
 * @param props the row's settings
 * @param props.check the open check
 * @param props.now the current time in milliseconds, for the check's age
 * @param props.disabled whether the buttons are disabled
 * @param props.actions the posts that close the check
 */
function OpenRow({ check, now, disabled, actions }: RowProps) {
  const [closing, setClosing] = useState<CheckResult | "later" | null>(null);
  const asked = CLOSES.find(({ result }) => result === closing);
  return (
    <div className="runs-extra-row">
      <OpenHead check={check} now={now} />
      {asked === undefined ? (
        <CloseButtons disabled={disabled} isParkable={isParkable(check)} onAsk={setClosing} />
      ) : <AskedField asked={asked} id={check.id} now={now} actions={actions} onDone={() => setClosing(null)} />}
    </div>
  );
}

/**
 * The field of the button a person pressed: a close sends its evidence, a park its day too, and a park that was taken closes the field, since its row stays.
 * @param props the field's settings
 * @param props.asked the button pressed, with its question
 * @param props.id the check's id
 * @param props.now the current time in milliseconds, which limits a park's days
 * @param props.actions the posts that close and park the check
 * @param props.onDone closes the field
 */
function AskedField({ asked, id, now, actions, onDone }: AskedFieldProps) {
  const { result, question } = asked;
  const park = async (evidence: string, until: string) => {
    const refused = await actions.park(id, until, evidence);
    if (refused === null) onDone();
    return refused;
  };
  const send = result === "later" ? park : (evidence: string) => actions.close(id, result, evidence);
  return <CloseField question={question} now={result === "later" ? now : null} onSend={send} onCancel={onDone} />;
}

function OpenHead({ check, now }: CheckNowProps) {
  return (
    <>
      <Title check={check} />
      <div className="run-meta">{openMeta(check, now)}</div>
    </>
  );
}

function CloseButtons({ disabled, isParkable: isLaterOffered, onAsk }: CloseButtonsProps) {
  return (
    <div className="after-merge-actions">
      {CLOSES.filter(({ result }) => result !== "later" || isLaterOffered).map(({ result, button }) => <button key={result} type="button" className="ghost ghost-small" disabled={disabled} onClick={() => onAsk(result)}>{button}</button>)}
    </div>
  );
}

/**
 * The one-line field a close is sent from: its question, Close (pressable only on one line of 1 to 300 characters) and Cancel, and the board's sentence when it refused. A park's field also asks the day, empty until
 * the person picks one, and sends with Park.
 * @param props the field's settings
 * @param props.question the question the field asks
 * @param props.now the current time for a park, whose days it limits, or null for a close
 * @param props.onSend sends the field's text as the evidence, with the day of a park, and resolves to the board's refusal or null
 * @param props.onCancel closes the field without sending
 */
function CloseField({ question, now, onSend, onCancel }: CloseFieldProps) {
  const [text, setText] = useState("");
  const [until, setUntil] = useState("");
  const { sending, refusal, send } = useSend(() => onSend(text, until));
  return (
    <div className="after-merge-field">
      <CloseInput question={question} text={text} setText={setText} />
      {now === null ? null : <UntilInput now={now} until={until} setUntil={setUntil} />}
      <CloseActions label={now === null ? "Close" : "Park"} isReady={isSendable(text) && (now === null || isParkDay(until, now))} sending={sending} send={send} onCancel={onCancel} refusal={refusal} />
    </div>
  );
}

/** One field's send: whether it is under way, and the board's refusal of the last one; `post` sends what the field holds. */
function useSend(post: Post) {
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  return { sending, refusal, send: () => sendClose({ post, setSending, setRefusal }) };
}

async function sendClose({ post, setSending, setRefusal }: CloseSend): Promise<void> {
  setSending(true);
  const refused = await post();
  setSending(false);
  setRefusal(refused);
}

function CloseInput({ question, text, setText }: CloseInputProps) {
  return <input type="text" className="after-merge-input" aria-label={question} placeholder={question} maxLength={EVIDENCE_CHARS + 1} value={text} onChange={(event) => setText(event.target.value)} />;
}

function UntilInput({ now, until, setUntil }: UntilInputProps) {
  const { first, last } = parkDays(now);
  return (
    <label className="run-meta">
      Until <input type="date" className="after-merge-input" min={first} max={last} value={until} onChange={(event) => setUntil(event.target.value)} />
    </label>
  );
}

function CloseActions({ label, isReady, sending, send, onCancel, refusal }: CloseActionsProps) {
  return (
    <>
      <button type="button" className="primary ghost-small" disabled={!isReady || sending} aria-busy={sending} onClick={() => void send()}>{label}</button>
      <button type="button" className="ghost ghost-small" onClick={onCancel}>Cancel</button>
      {refusal === null ? null : <div role="alert" className="run-meta after-merge-refused">{refusal}</div>}
    </>
  );
}
