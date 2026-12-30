import type { SecretFormProps } from "./SecretForm.types.ts";

export function SecretForm({ plugin, secret, value, setValue, ready, save }: SecretFormProps) {
  return (
    <form className="plugin-add" onSubmit={(event) => { event.preventDefault(); save(); }}>
      <label className="plugin-add-field">
        <span className="plugin-command-label">Set {secret.setting}:</span>
        <input type="password" className="plugin-add-input" autoComplete="off" spellCheck={false} placeholder="Paste it here: it is not shown again" value={value} onChange={(event) => setValue(event.target.value)} />
      </label>
      <button type="submit" className="primary primary-small" disabled={!ready}>Save {secret.setting}</button>
      <span className="plugin-lock">Stored in {secret.field.place}{secret.field.sets === null ? "" : `, and ${secret.field.sets} is set to point at it`}, then {plugin.name}'s check runs.</span>
    </form>
  );
}
