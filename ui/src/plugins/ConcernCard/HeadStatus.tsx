import { usePage } from "../PageContext.ts";
import { statusOf } from "../plugins-model.ts";
import { Dot } from "../StatusDot.tsx";
import type { HeadStatusProps } from "./HeadStatus.types.ts";

export function HeadStatus({ concern }: HeadStatusProps) {
  const { unchecked } = usePage();
  const status = statusOf(concern, unchecked);
  return <span className={`plugin-status tone-text-${status.tone}`}><Dot tone={status.tone} />{status.text}</span>;
}
