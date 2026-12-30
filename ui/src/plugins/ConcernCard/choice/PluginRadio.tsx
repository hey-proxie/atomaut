import { usePage } from "../../PageContext.ts";
import type { PluginRadioProps } from "./PluginRadio.types.ts";

export function PluginRadio({ concern, plugin, pick, blocked }: PluginRadioProps) {
  const { answer, changes } = usePage();
  return (
    <input type="radio" name={`active-${concern.concern}`} checked={plugin.enabled} disabled={pick !== null && blocked} readOnly={pick === null}
      onChange={() => pick !== null && pick.action !== null && changes.act(pick.action, plugin, { concern, answer })} />
  );
}
