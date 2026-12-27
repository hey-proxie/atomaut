import type { Option } from "./new-ticket-model.types.ts";
import type { ChoiceSelectProps, ManualFieldsProps, ParentFieldProps, PlacementSectionProps, PlacementToggleProps } from "./PlacementSection.types.ts";

const AUTO_TEXT = "The writer picks the project, repository, goal and priority from your request. You can change any of them on the ticket afterwards.";
const UNSET_LABEL = "Not set";

const plain = (values: readonly string[]): Option[] => values.map((value) => ({ value, label: value }));

/**
 * Who places the ticket: the writer (Auto, with its sentence) or the person (Manual, with the five fields).
 * @param props the placement's props
 * @param props.form the form being filed
 * @param props.options the choices Manual placement offers
 * @param props.onChange takes the fields that changed
 */
export function PlacementSection({ form, options, onChange }: PlacementSectionProps) {
  return (
    <div className="nt-placement">
      <div className="nt-placement-head">
        <span className="nt-placement-title">Placement</span>
        <PlacementToggle placement={form.placement} onChoose={(placement) => onChange({ placement })} />
      </div>
      {form.placement === "auto" ? <p className="nt-auto-text">{AUTO_TEXT}</p> : <ManualFields form={form} options={options} onChange={onChange} />}
    </div>
  );
}

/**
 * The five choices Manual placement sets, which the writer then uses as given.
 * @param props the Manual fields' props
 * @param props.form the form being filed
 * @param props.options the choices Manual placement offers
 * @param props.onChange takes the fields that changed
 */
function ManualFields({ form, options, onChange }: ManualFieldsProps) {
  return (
    <div className="nt-fields">
      <ChoiceSelect label="Project" value={form.project} options={plain(options.projects)} onChange={(project) => onChange({ project })} />
      <ChoiceSelect label="Repository" value={form.repo} options={plain(options.repos)} onChange={(repository) => onChange({ repo: repository })} />
      <ChoiceSelect label="Goal" value={form.goal} options={plain(options.goals)} onChange={(goal) => onChange({ goal })} />
      <ChoiceSelect label="Priority" value={form.priority} options={options.priorities} onChange={(priority) => onChange({ priority })} />
      <ParentField value={form.parent} onChange={(parent) => onChange({ parent })} />
    </div>
  );
}

/**
 * The optional parent ticket, which makes the ticket a sub-issue.
 * @param props the field's props
 * @param props.value the parent ticket typed, or empty
 * @param props.onChange takes the parent ticket as typed
 */
function ParentField({ value, onChange }: ParentFieldProps) {
  return (
    <label className="nt-parent">
      <span>Parent ticket <span className="nt-optional">(optional, makes this a sub-issue)</span></span>
      <input type="text" value={value} placeholder="A11-24" onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

/**
 * A select of the Manual grid: "Not set" first, which sends nothing so the writer chooses it, then the options.
 * @param props the select's props
 * @param props.label the field's name
 * @param props.value the value chosen, or empty for Not set
 * @param props.options the options to choose from
 * @param props.onChange takes the value chosen
 */
function ChoiceSelect({ label, value, options, onChange }: ChoiceSelectProps) {
  return (
    <label>
      {label}
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="">{UNSET_LABEL}</option>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </label>
  );
}

/**
 * The Auto and Manual toggle: one radio of two, Auto chosen when the dialog opens.
 * @param props the toggle's props
 * @param props.placement the placement chosen
 * @param props.onChoose takes the placement the person picks
 */
function PlacementToggle({ placement, onChoose }: PlacementToggleProps) {
  return (
    <div role="radiogroup" aria-label="Placement" className="nt-toggle">
      <button type="button" role="radio" aria-checked={placement === "auto"} onClick={() => onChoose("auto")}>Auto</button>
      <button type="button" role="radio" aria-checked={placement === "manual"} onClick={() => onChoose("manual")}>Manual</button>
    </div>
  );
}
