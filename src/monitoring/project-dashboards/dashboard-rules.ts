/**
 * What a project's file must be to reach Grafana (HEY-497). Grafana stops saving EVERY dashboard of a folder, atomaut's own included, when one uid or one title is used twice in it, so both are claimed by one file only.
 * @module
 */
import type { Claims, DashboardName, Judgement } from "./project-dashboards.types.ts";

const MOST_BYTES = 1_000_000;
const FILE_NAME = /^[A-Za-z0-9._-]+\.json$/;
/** A uid as Grafana takes one. */
const UID = /^[A-Za-z0-9_-]{1,40}$/;

/**
 * What the dashboard file `name` holding `text` is known by, or why it is refused.
 * @param name the file's name
 * @param text what the file holds
 */
export function judged(name: string, text: string): Judgement {
  if (!isDashboardFileName(name)) return { refused: "its name is not letters, digits, '.', '_' and '-'" };
  if (Buffer.byteLength(text) > MOST_BYTES) return { refused: "it is larger than 1 MB" };
  return judgedContent(dashboardOf(text));
}

/**
 * What the installed file holding `text` is known by, or why it is no dashboard. Its size was judged when it was taken, and its marks have made it longer since.
 * @param text what the installed file holds
 */
export function judgedInstalled(text: string): Judgement {
  return judgedContent(dashboardOf(text));
}

/**
 * Whether `name` may be a project's dashboard file: it is put into a path, here and at the code host.
 * @param name the file's name
 */
export function isDashboardFileName(name: string): boolean {
  return FILE_NAME.test(name);
}

function judgedContent(dashboard: Readonly<Record<string, unknown>> | null): Judgement {
  if (dashboard === null || !Array.isArray(dashboard.panels)) return { refused: "it is not a JSON object with a panels list" };
  const { uid, title } = dashboard;
  if (typeof uid !== "string" || !UID.test(uid)) return { refused: "it has no uid of at most 40 letters, digits, '-' and '_'" };
  if (typeof title !== "string" || title === "") return { refused: "it has no title" };
  return { uid, title };
}

/**
 * The title `text` holds, or words that say it has none.
 * @param text what a dashboard file holds
 */
export function titleOf(text: string): string {
  const title = dashboardOf(text)?.title;
  return typeof title === "string" ? title : "(untitled)";
}

/** `text` read as a JSON object, or null when it is not one. */
function dashboardOf(text: string): Readonly<Record<string, unknown>> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** No claim on any uid or title. */
export function noClaims(): Claims {
  return { uids: new Map(), titles: new Map() };
}

/**
 * Why `dashboard` cannot stand beside what is claimed, or null when it can.
 * @param claims who holds each uid and title
 * @param dashboard what the file is known by
 */
export function clashOf(claims: Claims, dashboard: DashboardName): string | null {
  const uidHolder = claims.uids.get(dashboard.uid);
  if (uidHolder !== undefined) return `its uid "${dashboard.uid}" is used by ${uidHolder}`;
  const titleHolder = claims.titles.get(dashboard.title);
  return titleHolder === undefined ? null : `its title "${dashboard.title}" is used by ${titleHolder}`;
}

/**
 * Claims what `text` is known by for `holder`, whatever else is wrong with the file: Grafana reads a uid and a title from any file.
 * @param claims who holds each uid and title
 * @param text what the file holds
 * @param holder the words the file is named with
 */
export function claimText(claims: Claims, text: string, holder: string): void {
  const { uid, title } = dashboardOf(text) ?? {};
  claimName(claims, { uid: typeof uid === "string" ? uid : undefined, title: typeof title === "string" ? title : undefined }, holder);
}

/**
 * Claims the uid and title of `dashboard` for `holder`.
 * @param claims who holds each uid and title
 * @param dashboard what the file is known by
 * @param dashboard.uid its uid, where it has one
 * @param dashboard.title its title, where it has one
 * @param holder the words the file is named with
 */
export function claimName(claims: Claims, { uid, title }: Partial<DashboardName>, holder: string): void {
  if (uid !== undefined) claims.uids.set(uid, holder);
  if (title !== undefined) claims.titles.set(title, holder);
}
