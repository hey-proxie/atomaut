import { usePage } from "../../PageContext.ts";
import { pickOf } from "../../plugins-model.ts";
import { OptionWords } from "./OptionWords.tsx";
import type { PluginOptionProps } from "./PluginOption.types.ts";
import { PluginRadio } from "./PluginRadio.tsx";

export function PluginOption({ concern, plugin }: PluginOptionProps) {
  const { controls, changes } = usePage();
  const pick = pickOf(plugin);
  const blocked = !controls || changes.busy || (pick !== null && (pick.action === null || pick.reason !== null));
  return (
    <label className={`plugin-choice-option${plugin.enabled ? " plugin-choice-option-on" : ""}`}>
      <PluginRadio concern={concern} plugin={plugin} pick={pick} blocked={blocked} />
      <OptionWords plugin={plugin} pick={pick} />
    </label>
  );
}
