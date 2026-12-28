// @ts-check
/** HEY-496, HEY-497: reads atomaut's dashboard files and the metrics their panels and annotations ask for, for the tests that check each one is sent */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { MONITORING_DIR } from "./journal.ts";
import type { DashboardFile } from "./what-holds-us-back.types.ts";

const DASHBOARDS = join(MONITORING_DIR, "grafana/dashboards");

/** The names of the dashboard files atomaut ships. */
export const dashboardNames = (): string[] => readdirSync(DASHBOARDS).filter((name) => name.endsWith(".json"));

/** The dashboard file `name`, read. */
export const dashboardFile = (name: string): DashboardFile => JSON.parse(readFileSync(join(DASHBOARDS, name), "utf8")) as DashboardFile;

/** The metrics the panels and annotations of `dashboard` query. */
export const queriedBy = (dashboard: DashboardFile): string[] =>
  [...dashboard.panels.flatMap((panel) => panel.targets ?? []), ...(dashboard.annotations?.list ?? [])].flatMap(({ expr }) => expr.match(/\b(?:host|atomaut)_[a-z0-9_]+/g) ?? []);
