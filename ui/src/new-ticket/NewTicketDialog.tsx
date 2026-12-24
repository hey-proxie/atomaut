import { useEffect, useRef, type RefObject, type SubmitEvent } from "react";
import { MAX_CREATED, WRITER_REQUEST_CHARS } from "../../../src/ticket-mode/run-filing/writer-limits.ts";
import type { ConfigView } from "../api/types.ts";
import { useModalFocus } from "../lifecycle/use-modal-focus.ts";
import { settingsHref } from "../shell/routes.ts";
import { CloseIcon, SlidersIcon } from "./icons.tsx";
import { ModeCards } from "./ModeCards.tsx";
import { queuePillOf, sentenceEnding, writerPillOf, type ManualOptions } from "./new-ticket-model.ts";
import { AfterWritingSection } from "./AfterWritingSection.tsx";
import { useShell } from "../shell/ShellProvider.tsx";
import { PlacementSection } from "./PlacementSection.tsx";
import type { NewTicketRequest } from "./use-new-ticket-request.ts";

type DialogProps = Readonly<{ request: NewTicketRequest; config: ConfigView; /** The SSH connection that cannot be reached, whose pause holds Write ticket; null while it can. */ paused: string | null; options: ManualOptions; onClose: () => void }>;

/**
 * The New ticket dialog: the request, Quick or Grill, Auto or Manual placement, what happens to the tickets after writing, and the writer pill. The form and where the request is belong to the page (`request`), so this dialog
 * shows them as they are when it opens, and closing it stops nothing. The focus goes to the request, stays inside, and goes back to the button that opened it.
 * @param props the request, the config it is stamped with and the dialog's inputs
 * @param props.request the form and the request's state, which the page owns
 * @param props.config the saved settings the request is stamped with
 * @param props.paused the unreachable connection that holds Write ticket, or null while it can be reached
 * @param props.options the choices for manual placement
 * @param props.onClose closes the dialog
 */
export function NewTicketDialog({ request, config, paused, options, onClose }: DialogProps) {
  const { dialog, onKeyDown, field } = useDialogFocus(onClose);
  return (
    <div className="nt-overlay">
      <form ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="New ticket" className="nt-dialog" onKeyDown={onKeyDown} onSubmit={(event) => submitRequest(event, request)}>
        <DialogHead onClose={onClose} />
        <DialogBody request={request} config={config} paused={paused} options={options} field={field} />
        <Footer request={request} config={config} paused={paused} onClose={onClose} />
      </form>
    </div>
  );
}

/**
 * The dialog's focus: the modal's, then the request's box, focused as the dialog opens.
 * @param onClose closes the dialog
 */
function useDialogFocus(onClose: () => void) {
  const modal = useModalFocus<HTMLFormElement>(onClose);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => field.current?.focus(), []);
  return { ...modal, field };
}

function submitRequest(event: SubmitEvent, request: NewTicketRequest) {
  event.preventDefault();
  request.send();
}

function DialogHead({ onClose }: Readonly<{ onClose: () => void }>) {
  return (
    <div className="nt-head">
      <h2 className="nt-title">New ticket</h2>
      <button type="button" className="ghost nt-close" aria-label="Close" onClick={onClose}><CloseIcon /></button>
    </div>
  );
}

function DialogBody({ request, config, paused, options, field }: Readonly<Pick<DialogProps, "request" | "config" | "paused" | "options"> & { field: RefObject<HTMLTextAreaElement | null> }>) {
  const { queue } = useShell();
  return (
    <div className="nt-body">
      {request.sending.phase === "refused" ? <RefusedBox sentence={request.sending.sentence} /> : null}
      <RequestField request={request.form.request} onChange={(text) => request.change({ request: text })} field={field} />
      <ModeCards mode={request.form.mode} grill={config.writerGrill} onChoose={(mode) => request.change({ mode })} />
      <PlacementSection form={request.form} options={options} onChange={request.change} />
      <AfterWritingSection after={request.form.after} queue={queue.data} disabled={request.sending.phase === "sending" || paused !== null} onChoose={(after) => request.change({ after })} />
    </div>
  );
}

/**
 * Cancel and Write ticket: the latter reads Sending… and is busy while the request goes out, and says why it cannot be pressed when it cannot.
 * @param props the footer's inputs
 * @param props.request the request whose start and sending state the buttons show
 * @param props.config the saved settings the pills show
 * @param props.paused the unreachable connection that holds Write ticket, or null
 * @param props.onClose closes the dialog
 */
function Footer({ request, config, paused, onClose }: Pick<DialogProps, "request" | "config" | "paused" | "onClose">) {
  const queues = request.form.after === "queue";
  return (
    <div className="nt-foot">
      <div className="nt-pills"><WriterPill config={config} />{queues ? <QueuePill config={config} /> : null}</div>
      <button type="button" className="ghost nt-cancel" onClick={onClose}>Cancel</button>
      <WriteButton request={request} paused={paused} queues={queues} />
    </div>
  );
}

function WriteButton({ request, paused, queues }: Readonly<{ request: NewTicketRequest; paused: string | null; queues: boolean }>) {
  const sending = request.sending.phase === "sending";
  return (
    <button type="submit" className="primary nt-write" disabled={!request.start.enabled || sending || paused !== null} aria-busy={sending} title={paused === null ? (request.start.reason ?? "") : `Paused until ${paused} is reachable`}>
      {sending ? "Sending…" : queues ? "Write and queue" : "Write ticket"}
    </button>
  );
}

/**
 * The writer's pill: its model and effort, as the next request is stamped with them.
 * @param props the saved settings
 * @param props.config the config the writer's model and effort come from
 */
function WriterPill({ config }: Readonly<{ config: ConfigView }>) {
  const { model, effort, title, label } = writerPillOf(config);
  return <ChoicePill name="Writer" choice={`${model} · ${effort}`} title={title} label={label} />;
}

/**
 * A footer pill: a saved choice the request is stamped with, by its name, linking to Settings, where it is changed.
 * @param props the pill's name, its choice and its labels
 * @param props.name the name the pill shows
 * @param props.choice the saved choice the pill shows
 * @param props.title the pill's tooltip
 * @param props.label the pill's accessible label
 * @param props.className the pill's class, the default one unless given
 */
function ChoicePill({ name, choice, title, label, className = "nt-pill" }: Readonly<{ name: string; choice: string; title: string; label: string; className?: string }>) {
  return (
    <a className={className} href={settingsHref} title={title} aria-label={label}>
      <SlidersIcon />
      <span>{name}</span>
      <span className="nt-pill-choice">{choice}</span>
    </a>
  );
}

/**
 * The Queue pill beside the Writer's, while "Queue them" is chosen: the queue defaults the request is stamped with.
 * @param props the saved settings
 * @param props.config the config the queue defaults come from
 */
function QueuePill({ config }: Readonly<{ config: ConfigView }>) {
  const { choice, title, label } = queuePillOf(config);
  return <ChoicePill name="Queue" choice={choice} title={title} label={label} className="nt-pill nt-queue-pill" />;
}

/**
 * The box of a request the server refused: its sentence, and that nothing the person entered is lost.
 * @param props the refusal
 * @param props.sentence the server's sentence for the refusal
 */
function RefusedBox({ sentence }: Readonly<{ sentence: string }>) {
  return (
    <div role="alert" className="nt-refused">
      <strong>Not sent.</strong> {sentenceEnding(sentence)} Your request is still here.
    </div>
  );
}

/**
 * The request's box, labelled, with how long it is and how many tickets it may become.
 * @param props the request's text and how it changes
 * @param props.request the text in the box
 * @param props.onChange called with the new text as the person types
 * @param props.field the ref the box is focused through
 */
function RequestField({ request, onChange, field }: Readonly<{ request: string; onChange: (request: string) => void; field: RefObject<HTMLTextAreaElement | null> }>) {
  return (
    <div className="nt-field">
      <label htmlFor="new-ticket-request" className="nt-label">What is the ticket for?</label>
      <textarea
        ref={field} id="new-ticket-request" className="nt-request" rows={5} maxLength={WRITER_REQUEST_CHARS} value={request} aria-describedby="new-ticket-count"
        placeholder="Describe it in plain words. The writer turns it into one or more tickets." onChange={(event) => onChange(event.target.value)}
      />
      <span id="new-ticket-count" className="nt-hint">{request.length} / {WRITER_REQUEST_CHARS} · one request can become up to {MAX_CREATED} tickets</span>
    </div>
  );
}
