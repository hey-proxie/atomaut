import { shownPlugin } from "../plugins-model.ts";
import type { WhichPluginProps } from "./WhichPlugin.types.ts";

export function WhichPlugin({ concern }: WhichPluginProps) {
  const shown = shownPlugin(concern);
  return (
    <span className="plugin-which">
      <span className="plugin-which-name">{shown?.name ?? "None"}</span>
      {shown === null ? null : <span className="plugin-chip">v{shown.contract}</span>}
    </span>
  );
}
