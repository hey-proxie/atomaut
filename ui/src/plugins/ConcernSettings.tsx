import type { Row } from "../../../src/ticket-mode/settings-view/settings-view.types.ts";
import type { Editing } from "../settings/host-file/HostFileSection.types.ts";
import { SettingRow } from "../settings/host-file/SettingRow.tsx";
import { idOf } from "../settings/settings-model.ts";
import type { ConcernSettingsProps } from "./ConcernSettings.types.ts";
import { usePage } from "./PageContext.ts";

/** A concern's own settings, as the boards draw them under its checks: a card of the host file's rows, each edited in place through the Settings flow (staged, reviewed, saved).
 * @param props the concern's groups of settings rows
 * @param props.groups the groups whose rows are drawn, in order
 */
export function ConcernSettings({ groups }: ConcernSettingsProps) {
  const { editing } = usePage();
  const staged = new Set(editing.staged.map(({ id }) => id));
  const rows = groups.flatMap((group) => group.rows);
  if (rows.length === 0) return null;
  return (
    <div className="settings-card">
      {rows.map((row) => settingRowOf(row, editing, staged))}
    </div>
  );
}

function settingRowOf(row: Row, editing: Editing, staged: ReadonlySet<string>) {
  const id = idOf(row);
  const edit = row.editable && row.input !== null ? { draft: editing.drafts[id], onType: (text: string) => editing.type(id, text), readOnly: editing.remote !== null } : null;
  return <SettingRow key={id} row={row} edit={edit} staged={staged.has(id)} problem={editing.problems[id]} />;
}
