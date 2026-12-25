import { AttentionBadge } from "../plugins/AttentionBadge.tsx";
import { SETTINGS_SECTIONS, settingsSectionHref } from "./routes.ts";
import type { PageProps } from "./index.types.ts";
import type { SettingsLinkProps } from "./SettingsNav.types.ts";

/** The Settings sub-nav of the Settings and Plugins pages: its four sections, the current one marked, and the Plugins link with the number of plugins that need attention. At 1024px and below it is the strip of pills under the top bar.
 * @param props the sub-nav's content
 * @param props.page the Settings or Plugins page on screen, whose section is marked
 */
export function SettingsNav({ page }: PageProps) {
  return (
    <nav aria-label="Settings sections" className="sidebar-section strip">
      <div className="section-label">Settings</div>
      {SETTINGS_SECTIONS.map(({ id, label }) => <SettingsLink key={id} id={id} label={label} current={page === id} />)}
    </nav>
  );
}

function SettingsLink({ id, label, current }: SettingsLinkProps) {
  return (
    <a className="sub-nav-link" href={settingsSectionHref(id)} {...(current ? { "aria-current": "page" as const } : {})}>
      {label}
      {id === "plugins" ? <AttentionBadge /> : null}
    </a>
  );
}
