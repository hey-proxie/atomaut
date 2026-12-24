const PLACEHOLDER = /\{(\w+)\}/g;

/**
 * An instruction of the host file with each placeholder that `values` names, such as `{request}`, filled in. It reads `instruction` once and puts every value in
 * as it is written: a `$` in a person's request is not a replacement pattern, and a `{dir}` in it is not a placeholder. A placeholder `values` does not name stays.
 * @param instruction the instruction, with its placeholders
 * @param values the text of each placeholder, by name
 */
export function instructionText(instruction: string, values: Readonly<Record<string, string>>): string {
  return instruction.replaceAll(PLACEHOLDER, (placeholder, name: string) => (Object.hasOwn(values, name) ? values[name] : placeholder));
}
