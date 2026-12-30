import { buttonsOf, lockReasons } from "../../plugins-model.ts";
import { ActionButton } from "./ActionButton.tsx";
import type { ActionListProps } from "./ActionList.types.ts";
import { ActionLocks } from "./ActionLocks.tsx";

export function ActionList({ concern, plugin }: ActionListProps) {
  const buttons = buttonsOf(plugin);
  const reasons = lockReasons(plugin);
  const isEmpty = buttons.length === 0 && reasons.length === 0;
  if (isEmpty) return null;
  return (
    <div className="plugin-actions">
      {buttons.map((name) => <ActionButton key={name} concern={concern} plugin={plugin} name={name} />)}
      <ActionLocks plugin={plugin} reasons={reasons} />
    </div>
  );
}
