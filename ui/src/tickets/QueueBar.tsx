import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { batchChoice, batchOverride, queueLabel } from "../../../src/ticket-mode/board-view/pull-status-and-notes.ts";
import type { ConfigView } from "../api/types.ts";
import { settingsSectionHref } from "../shell/routes.ts";
import { OptionsIcon } from "./icons.tsx";
import type { QueueOptions } from "./tickets-model.ts";
import type { BatchState } from "./use-queue-state.ts";
import type { SuggestionState } from "./use-suggestion.ts";
import { useDismiss } from "./use-dismiss.ts";

type PopoverProps = Readonly<{ config: ConfigView; options: QueueOptions; batch: BatchState; close: () => void; anchor: RefObject<HTMLElement | null>; cog: RefObject<HTMLElement | null> }>;

type BarProps = Readonly<{
  config: ConfigView;
  count: number;
  options: QueueOptions;
  batch: BatchState;
  busy: boolean;
  /** True while the instance cannot be reached: nothing can be queued. */
  paused: boolean;
  /** The model and effort past runs of the selected tickets' kind suggest, with its reason and sample size (A11-435). It only advises: Queue sends the batch's own choice. */
  suggestion: SuggestionState;
  onClear: () => void;
  onQueue: () => void;
}>;

/**
 * The bar that shows while tickets are selected: how many, Clear, the suggested model and effort when past runs give one, the Custom pill while the batch differs from the default, the Options cog that opens the popover, and Queue. It sticks
 * to the bottom of the page.
 * @param props the bar's props
 * @param props.config the instance's config
 * @param props.count how many tickets are selected
 * @param props.options the queue options of the selected tickets
 * @param props.batch the batch's state
 * @param props.busy true while a queue request is out
 * @param props.paused true while the instance cannot be reached
 * @param props.suggestion the suggestion the bar shows, when one is read
 * @param props.onClear called when Clear is pressed
 * @param props.onQueue called when Queue is pressed
 */
export function QueueBar({ config, count, options, batch, busy, paused, suggestion, onClear, onQueue }: BarProps) {
  return (
    <div role="region" aria-label="Queue selected tickets" className="queue-bar">
      <span className="queue-bar-count">{count} selected</span>
      <button type="button" className="ghost ghost-quiet" onClick={onClear}>Clear</button>
      <SuggestionLine {...suggestion} />
      {options.custom ? <span className="pill-tag pill-tag-warn">Custom · {options.customLabel}</span> : null}
      <RunOptionsButton config={config} options={options} batch={batch} />
      <button type="button" className="primary" disabled={busy || paused} onClick={onQueue}>{queueLabel(count)}</button>
    </div>
  );
}

function RunOptionsButton({ config, options, batch }: Pick<PopoverProps, "config" | "options" | "batch">) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const cog = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => setOpen(false), []);
  return (
    <div className="run-options-anchor" ref={anchor}>
      <OptionsButton open={open} cog={cog} onToggle={() => setOpen(!open)} />
      {open ? <RunOptions config={config} options={options} batch={batch} close={close} anchor={anchor} cog={cog} /> : null}
    </div>
  );
}

function OptionsButton({ open, cog, onToggle }: Readonly<{ open: boolean; cog: RefObject<HTMLButtonElement | null>; onToggle: () => void }>) {
  return (
    <button ref={cog} type="button" className="ghost" aria-label="Run options" aria-expanded={open} aria-haspopup="dialog" onClick={onToggle}>
      <OptionsIcon />
      Options
    </button>
  );
}

/**
 * The suggestion's line in the spacer's place, or the spacer when there is none. It is one line the bar shrinks from no width, so it never wraps the bar to a second row at phone width:
 * the rate and n come first, and the whole line is its title.
 * @param state the suggestion state the bar holds
 */
function SuggestionLine(state: SuggestionState) {
  const text = suggestionText(state);
  return text === null ? <div className="queue-bar-spacer" /> : <span className="queue-bar-suggestion" title={text}>{text}</span>;
}

/**
 * The suggestion's words: the model and effort with the first-pass rate, sample size and kind they were read from; the outcome log's error when it could not be read; or null.
 * @param state the suggestion state
 * @param state.suggestion the suggestion read, or null
 * @param state.refusal why the suggestion could not be read, or null
 */
function suggestionText({ suggestion, refusal }: SuggestionState): string | null {
  if (suggestion !== null) return `Suggested: ${suggestion.model}/${suggestion.effort} · ${suggestion.reason}`;
  return refusal === null ? null : `No suggestion: ${refusal}`;
}

/**
 * The Run options popover: the controls the Pick footer has, for this batch only. Plan first is offered while a selected ticket has no plan and the machine plans; Model and
 * Effort hold the batch's choice over the defaults; Change defaults goes to Settings; Reset puts the batch back on the defaults and ticks Plan first again.
 * @param props the popover's props
 * @param props.config the instance's config, which names the defaults and the choices
 * @param props.options the queue options of the selected tickets
 * @param props.batch the batch's state
 * @param props.close closes the popover
 * @param props.anchor the Options anchor, whose clicks do not dismiss the popover
 * @param props.cog the Options button, whose clicks do not dismiss the popover
 */
function RunOptions({ config, options, batch, close, anchor, cog }: PopoverProps) {
  useDismiss(close, anchor, cog);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => dialog.current?.focus(), []);
  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-label="Run options" className="popover run-options">
      <div className="popover-title">Run options <span className="popover-title-note">· this batch only</span></div>
      <BatchFields config={config} options={options} batch={batch} />
      <RunOptionsFoot batch={batch} />
    </div>
  );
}

function BatchFields({ config, options, batch }: Pick<PopoverProps, "config" | "options" | "batch">) {
  const { choice } = config;
  const change = (part: "model" | "effort", value: string) => batch.setOverride(batchOverride(choice, { ...batchChoice(choice, batch.override), [part]: value }));
  return (
    <>
      {options.planOffered ? <PlanFirstCheck config={config} batch={batch} /> : null}
      <ChoiceSelect label="Model" value={options.batch.model} choices={config.models} onChange={(value) => change("model", value)} />
      <ChoiceSelect label="Effort" value={options.batch.effort} choices={config.efforts} onChange={(value) => change("effort", value)} />
    </>
  );
}

function PlanFirstCheck({ config, batch }: Pick<PopoverProps, "config" | "batch">) {
  const { choice } = config;
  return (
    <label className="popover-check">
      <input type="checkbox" checked={batch.planFirst} onChange={(event) => batch.setPlanFirst(event.target.checked)} />
      Plan first <span className="popover-muted">({choice.planModel} · {choice.planEffort})</span>
    </label>
  );
}

function RunOptionsFoot({ batch }: Pick<PopoverProps, "batch">) {
  return (
    <div className="popover-foot">
      <a className="popover-link" href={settingsSectionHref("models")}>Change defaults</a>
      <button type="button" className="ghost ghost-small" onClick={() => { batch.setOverride({}); batch.setPlanFirst(true); }}>Reset</button>
    </div>
  );
}

/**
 * A labelled select of the popover: the model or the effort, from the choices the config names.
 * @param props the select's props
 * @param props.label the field's name
 * @param props.value the value shown
 * @param props.choices the choices the config names
 * @param props.onChange called with the value the person picks
 */
function ChoiceSelect({ label, value, choices, onChange }: Readonly<{ label: string; value: string; choices: readonly string[]; onChange: (value: string) => void }>) {
  return (
    <label className="popover-field">
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        {choices.map((choice) => <option key={choice} value={choice}>{choice}</option>)}
      </select>
    </label>
  );
}
