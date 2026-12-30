import { CommandLine } from "../../CopyButton.tsx";
import { SecretField } from "./SecretField.tsx";
import type { SecretRowProps } from "./SecretRow.types.ts";

export function SecretRow({ concern, plugin, secret, controls }: SecretRowProps) {
  const drawn = controls && plugin.installed && secret.field !== null;
  return (
    <div className="plugin-panel">
      {drawn && secret.field !== null ? <SecretField concern={concern} plugin={plugin} secret={{ ...secret, field: secret.field }} /> : null}
      <CommandLine label={drawn ? "Or on the host:" : `Set ${secret.setting}:`} text={secret.command} />
    </div>
  );
}
