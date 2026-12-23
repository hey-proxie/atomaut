import { useState } from "react";
import { useModalFocus } from "../lifecycle/use-modal-focus.ts";
import { MenuChevron } from "../tickets/icons.tsx";
import { useShell } from "./ShellProvider.tsx";
import { projectLabel } from "./shell-model.ts";

/**
 * The Project and Goal chips under the Tickets header at 1024px and below, where the sidebar's projects and goals are not drawn. Both open one dialog. Above 1024px they are not drawn
 * (`shell.css`). Nothing is drawn before the tickets are read, as the sidebar draws its skeleton then.
 */
export function ScopeChips() {
  const { tickets } = useShell();
  const [open, setOpen] = useState(false);
  if (tickets.data === null) return null;
  return (
    <>
      <ScopeChipRow open={open} onOpen={() => setOpen(true)} />
      {open ? <ScopeDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function ScopeChipRow({ open, onOpen }: Readonly<{ open: boolean; onOpen: () => void }>) {
  const { project, goals, goal } = useShell();
  const goalLabel = goals.find(({ id }) => id === goal)?.label ?? "";
  return (
    <div role="group" aria-label="Scope" className="scope-chips">
      <Chip kind="Project" value={project === null ? "" : projectLabel(project)} open={open} onOpen={onOpen} />
      <Chip kind="Goal" value={goalLabel} open={open} onOpen={onOpen} />
    </div>
  );
}

/**
 * A chip under the Tickets header: what it chooses, and what is chosen.
 * @param props the chip's content
 * @param props.kind the name of what it chooses, "Project" or "Goal"
 * @param props.value the label of what is chosen, or empty when nothing is
 * @param props.open whether the dialog is open
 * @param props.onOpen opens the dialog
 */
function Chip({ kind, value, open, onOpen }: Readonly<{ kind: string; value: string; open: boolean; onOpen: () => void }>) {
  return (
    <button type="button" className="scope-chip" aria-haspopup="dialog" aria-expanded={open} onClick={onOpen}>
      <span className="scope-chip-kind">{kind}</span>{" "}
      <span className="scope-chip-value">{value}</span>
      <MenuChevron />
    </button>
  );
}

/**
 * The Project and goal dialog: the sidebar's Projects and Goals lists, with the same state and handlers (`ProjectsAndGoals`), and Done. A bottom sheet on a phone and a centred panel on a
 * tablet (`shell.css`). The focus is kept inside it, Escape closes it, and a press on the dimmed page beside it closes it too.
 * @param props the dialog's content
 * @param props.onClose closes the dialog
 */
function ScopeDialog({ onClose }: Readonly<{ onClose: () => void }>) {
  return (
    <div className="sheet-overlay" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <ScopeSheet onClose={onClose} />
    </div>
  );
}

function ScopeSheet({ onClose }: Readonly<{ onClose: () => void }>) {
  const { dialog, onKeyDown } = useModalFocus(onClose);
  return (
    <div ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="scope-title" className="sheet scope-sheet" onKeyDown={onKeyDown}>
      <div className="sheet-grab" aria-hidden="true" />
      <ScopeHead onClose={onClose} />
      <ScopeBody />
    </div>
  );
}

function ScopeHead({ onClose }: Readonly<{ onClose: () => void }>) {
  return (
    <div className="sheet-head">
      <strong id="scope-title">Project and goal</strong>
      <button type="button" className="primary" onClick={onClose}>Done</button>
    </div>
  );
}

function ScopeBody() {
  return (
    <div className="sheet-body">
      <ProjectChoices />
      <GoalChoices />
    </div>
  );
}

function ProjectChoices() {
  const { projects, project, chooseProject } = useShell();
  return (
    <>
      <div className="section-label" id="scope-projects">Projects</div>
      <div role="group" aria-labelledby="scope-projects" className="scope-group">
        {projects.map(([name, count]) => <Choice key={name} label={projectLabel(name)} count={count} pressed={name === project} onPress={() => chooseProject(name)} />)}
      </div>
    </>
  );
}

function GoalChoices() {
  const { goals, goal, chooseGoal } = useShell();
  return (
    <>
      <div className="section-label" id="scope-goals">Goals</div>
      <div role="group" aria-labelledby="scope-goals" className="scope-group">
        {goals.map((entry) => <Choice key={entry.id} label={entry.label} count={entry.count} pressed={entry.id === goal} onPress={() => chooseGoal(entry.id)} />)}
      </div>
    </>
  );
}

/**
 * One choice of the sheet: a button pressed when it is the one shown, with its count, or none for a project not read yet.
 * @param props the choice's content
 * @param props.label the name shown on the button
 * @param props.count how many tickets it holds, or null for a project not read yet
 * @param props.pressed whether it is the one shown
 * @param props.onPress chooses it
 */
function Choice({ label, count, pressed, onPress }: Readonly<{ label: string; count: number | null; pressed: boolean; onPress: () => void }>) {
  return (
    <button type="button" className="scope-choice" aria-pressed={pressed} onClick={onPress}>
      <span className="scope-choice-label">{label}</span>
      {count === null ? null : <span className="scope-choice-count">{count}</span>}
    </button>
  );
}
