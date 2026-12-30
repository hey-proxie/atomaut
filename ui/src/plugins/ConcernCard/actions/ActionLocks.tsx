import type { ActionLocksProps } from "./ActionLocks.types.ts";

export function ActionLocks({ plugin, reasons }: ActionLocksProps) {
  const keepsSettings = plugin.controls.offered.includes("disable") && plugin.controls.refused.disable === undefined;
  return (
    <>
      {reasons.map((reason) => <span key={reason} className="plugin-lock">{reason}</span>)}
      {keepsSettings ? <span className="plugin-lock">Disabled plugins keep their settings, for <code>atomaut plugin enable {plugin.name}</code>.</span> : null}
    </>
  );
}
