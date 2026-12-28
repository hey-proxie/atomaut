/**
 * The two marks every dashboard carries (HEY-497): a release's deploy and a host's restart. Both are written here once; atomaut's own files hold them for the hosts their Host picker names, and a project's file is
 * given them, for all hosts, as it is installed.
 * @module
 */
import type { Annotation, Annotated } from "./project-dashboards.types.ts";

const STORE = { type: "prometheus", uid: "victoriametrics" } as const;

/**
 * The dashboard file `text` with both marks; an annotation of the same name that it already holds is left as it is, and a text that lacks neither is answered unchanged.
 * @param text a dashboard file's text, a JSON object
 */
export function withMarks(text: string): string {
  const dashboard = JSON.parse(text) as Annotated;
  const held = Array.isArray(dashboard.annotations?.list) ? dashboard.annotations.list as readonly (Partial<Annotation> | null)[] : [];
  const missing = marksFor("").filter(({ name }) => held.every((each) => each?.name !== name));
  if (missing.length === 0) return text;
  return `${JSON.stringify({ ...dashboard, annotations: { ...dashboard.annotations, list: [...held, ...missing] } })}\n`;
}

/**
 * The deploy and restart annotations for the hosts `selector` picks, such as `{host=~"$host"}`, or all of them when it is empty. Each value is the time of the mark (`useValueForTime`), in ms as Grafana takes it;
 * the boot time is rounded to the minute, which hides a second's wobble in it.
 * @param selector the label selector both queries carry
 */
export function marksFor(selector: string): Annotation[] {
  return [
    { name: "Deploys", datasource: STORE, enable: true, iconColor: "blue", useValueForTime: true, expr: `last_over_time(atomaut_deployed_at_seconds${selector}[1h]) * 1000`, titleFormat: "{{version}} deployed on {{host}}" },
    { name: "Restarts", datasource: STORE, enable: true, iconColor: "orange", useValueForTime: true, expr: `round(last_over_time(host_boot_time${selector}[1h]), 60) * 1000`, titleFormat: "{{host}} restarted" },
  ];
}
