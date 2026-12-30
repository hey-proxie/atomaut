import { CONTROL_LABEL } from "../../../../../src/ticket-mode/plugin-settings/plugins-section.ts";
import { usePage } from "../../PageContext.ts";
import type { ActionButtonProps } from "./ActionButton.types.ts";

export function ActionButton({ concern, plugin, name }: ActionButtonProps) {
  const { answer, changes } = usePage();
  return (
    <button type="button" className="ghost" aria-label={`${CONTROL_LABEL[name]} ${plugin.name}`} disabled={changes.busy || plugin.controls.refused[name] !== undefined}
      onClick={() => changes.act(name, plugin, { concern, answer })}>
      {CONTROL_LABEL[name]}
    </button>
  );
}
