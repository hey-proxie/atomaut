/**
 * library: this process's environment changed for one test case, and put back as it was
 */

/** Run `body` with `vars` laid over this process's environment, and put each back as it was. */
export function withEnv(vars: Record<string, string>, body: () => void): void {
  const before = Object.keys(vars).map((name) => ({ name, value: process.env[name] }));
  try {
    Object.assign(process.env, vars);
    body();
  } finally {
    before.forEach(restore);
  }
}

/** Put the variable `name` back to `value`, which is undefined when it was not set. */
function restore({ name, value }: { name: string; value: string | undefined }): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}
