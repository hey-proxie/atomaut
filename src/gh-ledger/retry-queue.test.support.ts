/** Test support: what `retry-queue.test.ts` and `retry-queue.e2e.test.ts` share. */
/** Lays `env` over this process's environment and answers what it was. */
export const setEnv = (env: Record<string, string>): NodeJS.ProcessEnv => {
  const saved = { ...process.env };
  Object.assign(process.env, env);
  return saved;
};
/** Puts each name of `env` back to what `saved` held. */
export const restoreEnv = (env: Record<string, string>, saved: NodeJS.ProcessEnv): void => {
  Object.keys(env).forEach((key) => {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  });
};
/** Runs `body` with `env` laid over this process's environment. */
export const withEnv = (env: Record<string, string>, body: () => void): void => {
  const saved = setEnv(env);
  try {
    body();
  } finally {
    restoreEnv(env, saved);
  }
};
