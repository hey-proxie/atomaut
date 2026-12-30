import { useState } from "react";

import { usePage } from "../../PageContext.ts";
import type { SecretFieldProps } from "./SecretField.types.ts";
import { SecretForm } from "./SecretForm.tsx";

/**
 * A secret's write-only field: a password input, which the browser never shows, with the place the value is stored and the key a save also points at it. The value is cleared as
 * it is sent, and nothing the page reads afterwards holds it, so a reload shows the field empty.
 * @param props the field's props
 * @param props.concern the concern the plugin belongs to
 * @param props.plugin the plugin the secret is for
 * @param props.secret the secret, with the place and the key its field takes
 */
export function SecretField({ concern, plugin, secret }: SecretFieldProps) {
  const { answer, changes } = usePage();
  const [value, setValue] = useState("");
  const isReady = !changes.busy && value.trim() !== "";
  const save = () => {
    if (!isReady) return;
    changes.storeSecret(plugin, concern, { setting: secret.setting, value, answer });
    setValue("");
  };
  return <SecretForm plugin={plugin} secret={secret} value={value} setValue={setValue} ready={isReady} save={save} />;
}
