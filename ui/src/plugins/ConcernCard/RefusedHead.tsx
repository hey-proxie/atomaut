import { Dot } from "../StatusDot.tsx";
import type { RefusedHeadProps } from "./RefusedHead.types.ts";

export function RefusedHead({ plugin }: RefusedHeadProps) {
  return (
    <div className="plugin-head plugin-head-static">
      <span className="plugin-name">{plugin}</span>
      <span className="plugin-purpose">Refused by the registry</span>
      <span className="plugin-status tone-text-danger"><Dot tone="danger" />Failed</span>
    </div>
  );
}
