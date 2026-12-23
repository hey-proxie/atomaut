import { GRILL_NEEDS_TERMINAL, GRILL_TEXT, type NewTicketForm } from "./new-ticket-model.ts";

type Mode = NewTicketForm["mode"];

/**
 * Quick or Grill. Grill is disabled, with the reason in place of its words, on a machine that names no terminal for it.
 * @param props the mode choice's inputs.
 * @param props.mode the mode chosen.
 * @param props.grill whether Grill can be chosen.
 * @param props.onChoose chooses a mode.
 */
export function ModeCards({ mode, grill, onChoose }: Readonly<{ mode: Mode; grill: boolean; onChoose: (mode: Mode) => void }>) {
  return (
    <div role="radiogroup" aria-label="How to write it" className="nt-modes">
      <ModeCard mode="quick" chosen={mode === "quick"} name="Quick" text="The writer files it straight away. No questions." onChoose={onChoose} />
      <ModeCard mode="grill" chosen={mode === "grill"} name="Grill" text={grill ? GRILL_TEXT : GRILL_NEEDS_TERMINAL} disabled={!grill} onChoose={onChoose} />
    </div>
  );
}

/**
 * One card of "How to write it": a radio with its name and what it does, the chosen one in the accent.
 * @param props the card's inputs.
 * @param props.mode the mode this card chooses.
 * @param props.chosen whether this card is the chosen one.
 * @param props.name the card's name, such as Quick.
 * @param props.text what the card says it does.
 * @param props.disabled whether the card can be chosen.
 * @param props.onChoose chooses the mode.
 */
function ModeCard({ mode, chosen, name, text, disabled = false, onChoose }: Readonly<{ mode: Mode; chosen: boolean; name: string; text: string; disabled?: boolean; onChoose: (mode: Mode) => void }>) {
  return (
    <label className={chosen ? "nt-mode nt-mode-chosen" : "nt-mode"}>
      <input type="radio" name="mode" value={mode} checked={chosen} disabled={disabled} onChange={() => onChoose(mode)} />
      <span>
        <span className="nt-mode-name">{name}</span>
        <span className="nt-mode-text">{text}</span>
      </span>
    </label>
  );
}
