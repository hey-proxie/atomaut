import { useState } from "react";
import { useModalFocus } from "../lifecycle/use-modal-focus.ts";
import { backupLine, RESTART_NOTE } from "./plugins-model.ts";
import type { Given, Pending } from "./use-changes.ts";

type Held = Record<string, string>;

/** What the inputs of `fields` hold to begin with: each setting's suggestion. */
const suggestions = (fields: Pending["fields"]): Held => Object.fromEntries(fields.map(({ setting, suggested }) => [setting, suggested]));

/** What the person gave, each of `held` trimmed. */
const trimmed = (held: Readonly<Held>): Given => Object.fromEntries(Object.entries(held).map(([setting, value]) => [setting, value.trim()]));

/**
 * The dialog that asks before a change the backend asks to have confirmed: an uninstall, a switch of a concern's plugin, a dangerous key of the host file. Its body is the backend's own
 * sentence, then the restart note and where the previous file is kept, as the boards have them. An install that needs files (HEY-239) asks for them here, one input each, filled with the
 * suggestion; the yes is off while one is blank. Cancel sends nothing, and what was typed is lost.
 * @param props the dialog's inputs
 * @param props.pending the change asked for: its heading, sentence, input fields, file and confirm label
 * @param props.onCancel called when the person cancels, and sends nothing
 * @param props.onConfirm called with what the person gave in the inputs, each trimmed
 */
export function ConfirmDialog({ pending, onCancel, onConfirm }: Readonly<{ pending: Pending; onCancel: () => void; onConfirm: (given: Given) => void }>) {
  const { dialog, onKeyDown } = useModalFocus(onCancel);
  const [held, setHeld] = useState(() => suggestions(pending.fields));
  return (
    <div className="dialog-overlay dialog-overlay-confirm">
      <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="confirm-title" className="dialog dialog-confirm" onKeyDown={onKeyDown}>
        <ConfirmBody pending={pending} held={held} setHeld={setHeld} />
        <ConfirmFoot pending={pending} held={held} onCancel={onCancel} onConfirm={onConfirm} />
      </div>
    </div>
  );
}

function ConfirmBody({ pending, held, setHeld }: Readonly<{ pending: Pending; held: Held; setHeld: (next: Held) => void }>) {
  return (
    <>
      <div className="dialog-head"><h2 id="confirm-title" className="dialog-title">{pending.heading}</h2></div>
      <div className="dialog-body dialog-body-words">
        <span>{pending.sentence} {RESTART_NOTE}</span>
        <ConfirmFields fields={pending.fields} held={held} setHeld={setHeld} />
        <span className="dialog-note">{backupLine(pending.file)}</span>
      </div>
    </>
  );
}

function ConfirmFields({ fields, held, setHeld }: Readonly<{ fields: Pending["fields"]; held: Held; setHeld: (next: Held) => void }>) {
  return <>{fields.map(({ setting, explanation }) => (
    <label key={setting} className="plugin-add-field">
      <span className="plugin-command-label">{setting}</span>
      <input type="text" className="plugin-add-input" autoComplete="off" spellCheck={false} value={held[setting] ?? ""} onChange={(event) => setHeld({ ...held, [setting]: event.target.value })} />
      <span className="dialog-note">{explanation}</span>
    </label>
  ))}</>;
}

function ConfirmFoot({ pending, held, onCancel, onConfirm }: Readonly<{ pending: Pending; held: Held; onCancel: () => void; onConfirm: (given: Given) => void }>) {
  const ready = Object.values(held).every((value) => value.trim() !== "");
  return (
    <div className="dialog-foot">
      <button type="button" className="ghost ghost-body" onClick={onCancel}>Cancel</button>
      <button type="button" className="primary" disabled={!ready} onClick={() => onConfirm(trimmed(held))}>{pending.confirm}</button>
    </div>
  );
}
