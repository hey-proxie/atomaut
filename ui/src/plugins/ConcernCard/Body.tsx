import { usePage } from "../PageContext.ts";
import { checkRowsOf, shownPlugin } from "../plugins-model.ts";
import type { BodyProps } from "./Body.types.ts";
import { Check } from "./Check.tsx";
import { PluginPart } from "./PluginPart.tsx";
import { SettingsPart } from "./SettingsPart.tsx";

/**
 * A concern of one plugin acts on it whatever its state; a concern with a choice acts on the chosen plugin, and the choice picks another.
 * @param props the body's props
 * @param props.concern the concern whose body is drawn
 */
export function Body({ concern }: BodyProps) {
  const { unchecked } = usePage();
  const target = shownPlugin(concern) ?? (concern.plugins.length === 1 ? concern.plugins[0] : null);
  return (
    <div className="plugin-body">
      {checkRowsOf(concern, unchecked).map((row) => <Check key={`${row.name}|${row.detail}`} row={row} />)}
      <PluginPart concern={concern} target={target} />
      <SettingsPart concern={concern} target={target} />
    </div>
  );
}
