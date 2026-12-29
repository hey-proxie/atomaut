/**
 * The value of a `--name=value` word of the report's command line.
 */

/**
 * @param argv the command's words
 * @param name the flag's name, such as `--issue`
 * @returns what follows `name=`, or undefined when the flag was not given
 */
export const flag = (argv: string[], name: string): string | undefined => argv.find((a) => a.startsWith(`${name}=`))?.split("=").slice(1).join("=");
