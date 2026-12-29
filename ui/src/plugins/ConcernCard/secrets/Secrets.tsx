import { SECRET_WORDS } from "../../../../../src/ticket-mode/plugin-settings/plugins-section.ts";
import { CommandLine } from "../../CopyButton.tsx";
import { usePage } from "../../PageContext.ts";
import { SecretRow } from "./SecretRow.tsx";
import type { SecretsProps } from "./Secrets.types.ts";

/**
 * A plugin's secrets: a write-only field for each the page takes once the plugin is installed, on this machine's own instance (A11-445), and the command that sets each, which a person may
 * run on the host instead. A plugin not installed shows its install command too.
 * @param props the secrets' props
 * @param props.concern the concern the plugin belongs to
 * @param props.plugin the plugin whose secrets are drawn
 */
export function Secrets({ concern, plugin }: SecretsProps) {
  const { controls } = usePage();
  if (plugin.secrets.length === 0) return null;
  return (
    <div className="plugin-panel">
      <p className="plugin-panel-words">{SECRET_WORDS}</p>
      {plugin.installed ? null : <CommandLine label="Install:" text={plugin.installCommand} />}
      {plugin.secrets.map((secret) => <SecretRow key={secret.setting} concern={concern} plugin={plugin} secret={secret} controls={controls} />)}
    </div>
  );
}
