import { useState, type Dispatch, type SetStateAction } from "react";
import { ageOf } from "../../../src/ticket-mode/after-merge/checks.ts";
import { safeHref } from "../../../src/ticket-mode/queue-view/board-view.ts";
import type { AfterMergeCheck, CheckResult, ConfigView } from "../api/types.ts";
import { manualOptionsOf } from "../new-ticket/new-ticket-model.ts";
import { NewTicketDialog } from "../new-ticket/NewTicketDialog.tsx";
import { useNewTicketRequest } from "../new-ticket/use-new-ticket-request.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import { CLOSES, EVIDENCE_CHARS, needsYouOf, openMeta, sendable, useAfterMergeActions, type AfterMergeActions } from "./after-merge-actions.ts";
import { ExtraGroup, GroupHeading } from "./ExtraGroup.tsx";

type RowProps = Readonly<{ check: AfterMergeCheck; now: number; disabled: boolean; actions: AfterMergeActions }>;

/**
 * The open After-merge checks, oldest first, as `GET /api/queue` lists them: "Needs you" over the checks that wait on the person for an escalation item, then "Failed: follow-up?" over the failed checks
 * whose follow-up is undecided, then every other open check, each with who runs it, its runner and its age. A group with no rows is not drawn. A row leaves when its check is closed, not with its run. Not drawn when
 * there are none.
 * @param props the list's settings
 * @param props.checks the checks to draw, oldest first
 * @param props.disabled whether the rows' buttons are disabled
 */
export function AfterMergeList({ checks, disabled }: Readonly<{ checks: readonly AfterMergeCheck[]; disabled: boolean }>) {
  const actions = useAfterMergeActions();
  if (checks.length === 0) return null;
  const row = { now: Date.now(), disabled, actions };
  return (
    <ExtraGroup label="After-merge checks" count={checks.length}>
      <AfterMergeRows checks={checks} row={row} />
    </ExtraGroup>
  );
}

function AfterMergeRows({ checks, row }: Readonly<{ checks: readonly AfterMergeCheck[]; row: Omit<RowProps, "check"> }>) {
  const failed = checks.filter((check) => check.state === "failed");
  return (
    <>
      <NeedsYouRows checks={checks} row={row} />
      {failed.length === 0 ? null : <GroupHeading label="Failed: follow-up?" />}
      {failed.map((check) => <FailedRow key={check.id} check={check} {...row} />)}
      {checks.filter((check) => check.state === "open" && needsYouOf(check) === null).map((check) => <OpenRow key={check.id} check={check} {...row} />)}
    </>
  );
}

function NeedsYouRows({ checks, row }: Readonly<{ checks: readonly AfterMergeCheck[]; row: Omit<RowProps, "check"> }>) {
  const needsYou = checks.filter((check) => check.state === "open" && needsYouOf(check) !== null);
  return (
    <>
      {needsYou.length === 0 ? null : <GroupHeading label="Needs you" />}
      {needsYou.map((check) => <OpenRow key={check.id} check={check} {...row} />)}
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

function FailedHead({ check, now }: Readonly<{ check: AfterMergeCheck; now: number }>) {
  return (
    <>
      <Title check={check} />
      <div className="run-meta">Failed: {check.result} · {ageOf(check.listedAt, now)}</div>
    </>
  );
}

function FailedActions({ disabled, onFile, onNoFollowUp }: Readonly<{ disabled: boolean; onFile: () => void; onNoFollowUp: () => void }>) {
  const { config } = useShell();
  const writes = config?.writer === true;
  return (
    <div className="after-merge-actions">
      <button type="button" className="ghost ghost-small" disabled={disabled || !writes} title={writes ? "" : "This machine names no ticket writer (tickets.writer)"} onClick={onFile}>File a follow-up</button>
      <button type="button" className="ghost ghost-small" disabled={disabled} onClick={onNoFollowUp}>No follow-up</button>
    </div>
  );
}

function FailedNotes({ check, refusal, filing, onQueued, onClose }: Readonly<{ check: AfterMergeCheck; refusal: string | null; filing: boolean; onQueued: (run: string) => void; onClose: () => void }>) {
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
function Title({ check }: Readonly<{ check: AfterMergeCheck }>) {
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
function FollowUpDialog({ check, config, onQueued, onClose }: Readonly<{ check: AfterMergeCheck; config: ConfigView; onQueued: (run: string) => void; onClose: () => void }>) {
  const { allTickets, unreachable, connection } = useShell();
  const request = useNewTicketRequest((view) => {
    const run = view.runs.at(-1);
    onClose();
    if (run !== undefined) onQueued(run.id);
  }, check.followUpText ?? "");
  return <NewTicketDialog request={request} config={config} paused={unreachable === null ? null : (connection?.name ?? "")} options={manualOptionsOf(config, allTickets)} onClose={onClose} />;
}

/**
 * An open check: who runs it, the runner the board sends it to, its age, the escalation item it needs the person for, whether it is overdue, and Passed, Failed and Superseded, each opening the row's field.
 * @param props the row's settings
 * @param props.check the open check
 * @param props.now the current time in milliseconds, for the check's age
 * @param props.disabled whether the buttons are disabled
 * @param props.actions the posts that close the check
 */
function OpenRow({ check, now, disabled, actions }: RowProps) {
  const [closing, setClosing] = useState<CheckResult | null>(null);
  const asked = CLOSES.find(({ result }) => result === closing);
  return (
    <div className="runs-extra-row">
      <OpenHead check={check} now={now} />
      {asked === undefined ? (
        <CloseButtons disabled={disabled} onAsk={setClosing} />
      ) : <CloseField question={asked.question} onSend={(evidence) => actions.close(check.id, asked.result, evidence)} onCancel={() => setClosing(null)} />}
    </div>
  );
}

function OpenHead({ check, now }: Readonly<{ check: AfterMergeCheck; now: number }>) {
  return (
    <>
      <Title check={check} />
      <div className="run-meta">{openMeta(check, now)}</div>
    </>
  );
}

function CloseButtons({ disabled, onAsk }: Readonly<{ disabled: boolean; onAsk: (result: CheckResult) => void }>) {
  return (
    <div className="after-merge-actions">
      {CLOSES.map(({ result, button }) => <button key={result} type="button" className="ghost ghost-small" disabled={disabled} onClick={() => onAsk(result)}>{button}</button>)}
    </div>
  );
}

/**
 * The one-line field a close is sent from: its question, Close (pressable only on one line of 1 to 300 characters) and Cancel, and the board's sentence when it refused.
 * @param props the field's settings
 * @param props.question the question the field asks
 * @param props.onSend sends the field's text as the close's evidence, and resolves to the board's refusal or null
 * @param props.onCancel closes the field without sending
 */
function CloseField({ question, onSend, onCancel }: Readonly<{ question: string; onSend: (evidence: string) => Promise<string | null>; onCancel: () => void }>) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const send = () => sendClose({ text, onSend, setSending, setRefusal });
  return (
    <div className="after-merge-field">
      <CloseInput question={question} text={text} setText={setText} />
      <CloseActions text={text} sending={sending} send={send} onCancel={onCancel} refusal={refusal} />
    </div>
  );
}

async function sendClose({ text, onSend, setSending, setRefusal }: Readonly<{ text: string; onSend: (evidence: string) => Promise<string | null>; setSending: Dispatch<SetStateAction<boolean>>; setRefusal: Dispatch<SetStateAction<string | null>> }>): Promise<void> {
  setSending(true);
  const refused = await onSend(text);
  setSending(false);
  setRefusal(refused);
}

function CloseInput({ question, text, setText }: Readonly<{ question: string; text: string; setText: (text: string) => void }>) {
  return <input type="text" className="after-merge-input" aria-label={question} placeholder={question} maxLength={EVIDENCE_CHARS + 1} value={text} onChange={(event) => setText(event.target.value)} />;
}

function CloseActions({ text, sending, send, onCancel, refusal }: Readonly<{ text: string; sending: boolean; send: () => Promise<void>; onCancel: () => void; refusal: string | null }>) {
  return (
    <>
      <button type="button" className="primary ghost-small" disabled={!sendable(text) || sending} aria-busy={sending} onClick={() => void send()}>Close</button>
      <button type="button" className="ghost ghost-small" onClick={onCancel}>Cancel</button>
      {refusal === null ? null : <div role="alert" className="run-meta after-merge-refused">{refusal}</div>}
    </>
  );
}
