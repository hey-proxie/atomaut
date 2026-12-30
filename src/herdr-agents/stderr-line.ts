/**
 * Where the paneless line goes by default: the stderr the gate's own `GATE:` lines go to.
 *
 * @param line the line to write
 */
export const sayOnStderr = (line: string) => process.stderr.write(`${line}\n`);
