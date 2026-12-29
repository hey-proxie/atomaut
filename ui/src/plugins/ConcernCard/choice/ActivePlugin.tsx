import { usePage } from "../../PageContext.ts";
import type { Concern } from "../../plugins-model.types.ts";
import type { ActivePluginProps } from "./ActivePlugin.types.ts";
import { PluginOption } from "./PluginOption.tsx";

/**
 * The "Active plugin" choice of a concern with more than one plugin. Picking another acts at once, after the backend's confirmation where it asks for one.
 * @param props the choice's props
 * @param props.concern the concern whose plugins are chosen between
 */
export function ActivePlugin({ concern }: ActivePluginProps) {
  const { changes } = usePage();
  return (
    <div className="plugin-choice">
      <fieldset className="plugin-choices">
        <legend className="plugin-choices-legend">Active plugin</legend>
        {concern.plugins.map((plugin) => <PluginOption key={plugin.name} concern={concern} plugin={plugin} />)}
      </fieldset>
      {changes.switched?.concern === concern.concern ? <div className="plugin-switched">{switchedWords(concern, changes.switched.name)}</div> : null}
    </div>
  );
}

/** What the card of `concern` says after a switch to the plugin `name`: the command the switch ran, or, for a plugin that asked for its files (that command is refused for it, HEY-239), that it is installed. Both need a restart. */
function switchedWords(concern: Concern, name: string) {
  const asked = concern.plugins.find((plugin) => plugin.name === name)?.installSettings.length ?? 0;
  return asked > 0 ? <>{name} is installed and needs a restart.</> : <>Switching runs <code>atomaut plugin enable {name}</code> and needs a restart.</>;
}
