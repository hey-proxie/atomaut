import type { ConfigView } from "../api/types.ts";
import { SaveStateText } from "./SaveStateText.tsx";
import type { ChoicePart, Choices } from "./use-choices.ts";

type Kind = "model" | "effort";

type Group = Readonly<{ id: string; title: string; words: string; model: ChoicePart; effort: ChoicePart }>;

const NEW_RUNS: Group = {
  id: "new-runs", title: "New runs", model: "model", effort: "effort",
  words: "The default for tickets you queue. The Tickets queue bar can choose otherwise for one batch.",
};
const PLANNING: Group = {
  id: "planning", title: "Planning", model: "planModel", effort: "planEffort",
  words: "A ticket queued with Plan first is planned on these before it runs. Planning decides for you, so it usually wants the most capable model.",
};
const WRITER: Group = {
  id: "writer", title: "Ticket writer", model: "writerModel", effort: "writerEffort",
  words: "A new-ticket request is written on these. Until one is chosen here, the host file's is used, and a choice here wins until it is set back to the host default.",
};

/**
 * "Defaults for new work": the model and effort of new runs, of planning (where a planner is configured) and of the ticket writer (where a writer is). They save as they change, through
 * `/api/choice`, and never go through the review of the host file. `disabled` holds them while the config is not the instance's own answer yet.
 * @param props what the section shows and where its choices go
 * @param props.config the instance's config, which says which groups there are
 * @param props.choices the saved choices and how to change them
 * @param props.disabled whether the selects wait, false by default
 */
export function ChoiceSection({ config, choices, disabled = false }: Readonly<{ config: ConfigView; choices: Choices; disabled?: boolean }>) {
  return (
    <>
      <DefaultsHeading />
      <ChoiceGroup group={NEW_RUNS} config={config} choices={choices} writer={false} disabled={disabled} />
      {config.planner ? <ChoiceGroup group={PLANNING} config={config} choices={choices} writer={false} disabled={disabled} /> : null}
      {config.writer ? <ChoiceGroup group={WRITER} config={config} choices={choices} writer disabled={disabled} /> : null}
    </>
  );
}

function DefaultsHeading() {
  return (
    <div className="settings-divider">
      <h2 className="settings-heading">Defaults for new work</h2>
      <p className="settings-section-words">These save as you change them. A run already on the queue keeps its own.</p>
    </div>
  );
}

function ChoiceGroup({ group, config, choices, writer, disabled }: Readonly<{ group: Group; config: ConfigView; choices: Choices; writer: boolean; disabled: boolean }>) {
  const hostDefault = (kind: Kind): string | null => (writer ? (config.writerDefault?.[kind] ?? "") : null);
  return (
    <section aria-labelledby={`h-${group.id}`} className="settings-section">
      <GroupHeading group={group} />
      <div className="settings-card">
        <ChoiceSelect id={`${group.id}-model`} kind="model" part={group.model} options={config.models} hostDefault={hostDefault("model")} choices={choices} disabled={disabled} />
        <ChoiceSelect id={`${group.id}-effort`} kind="effort" part={group.effort} options={config.efforts} hostDefault={hostDefault("effort")} choices={choices} disabled={disabled} />
      </div>
    </section>
  );
}

function GroupHeading({ group }: Readonly<{ group: Group }>) {
  return (
    <div>
      <h3 id={`h-${group.id}`} className="settings-section-title">{group.title}</h3>
      <p className="settings-section-words">{group.words}</p>
    </div>
  );
}

/**
 * One select that saves as it changes, with its quiet state beside it. The writer's first option clears the choice, so it names the host file's value that then applies.
 * @param props the select to draw and the choice it changes
 * @param props.id the select's id, which its label points at
 * @param props.kind whether it chooses the model or the effort
 * @param props.part the choice it saves
 * @param props.options the values the select offers
 * @param props.hostDefault the host file's value the first option names, or null outside the writer's group
 * @param props.choices the saved choices and how to change them
 * @param props.disabled whether the select waits
 */
function ChoiceSelect({ id, kind, part, options, hostDefault, choices, disabled }: Readonly<{ id: string; kind: Kind; part: ChoicePart; options: readonly string[]; hostDefault: string | null; choices: Choices; disabled: boolean }>) {
  return (
    <div className="settings-card-row">
      <label htmlFor={id} className="settings-label">{kind === "model" ? "Model" : "Effort"}</label>
      <ChoiceControl id={id} part={part} options={options} hostDefault={hostDefault} choices={choices} disabled={disabled} />
    </div>
  );
}

function ChoiceControl({ id, part, options, hostDefault, choices, disabled }: Readonly<{ id: string; part: ChoicePart; options: readonly string[]; hostDefault: string | null; choices: Choices; disabled: boolean }>) {
  return (
    <span className="settings-control">
      <SaveStateText state={choices.state(part)} />
      <select id={id} className="settings-select" value={choices.value(part)} disabled={disabled} onChange={(event) => choices.change(part, event.target.value)}>
        <ChoiceOptions hostDefault={hostDefault} options={options} />
      </select>
    </span>
  );
}

function ChoiceOptions({ hostDefault, options }: Readonly<{ hostDefault: string | null; options: readonly string[] }>) {
  return (
    <>
      {hostDefault === null ? null : <option value="">Host default: {hostDefault}</option>}
      {options.map((option) => <option key={option} value={option}>{option}</option>)}
    </>
  );
}
