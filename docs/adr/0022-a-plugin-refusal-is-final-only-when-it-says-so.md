# A plugin refusal is final only when it says so

A daemon's start that a plugin refuses exits 2, and is not restarted, only when the refusal says a restart cannot mend it: the error `create` throws carries `final: true` (the `FinalRefusal` type in `src/plugins/manifest.ts`). Any other refusal exits 1 and is restarted, as before. The marker is structural because a plugin imports core's types only (ADR 0001), and the default is "may mend" because a wrongly final refusal leaves the instance down until a person acts, while a wrongly mendable one only costs restarts. A start with several refusals is final only when all of them are.

## Considered options

- Every `PluginActivationRefusal` exits 2: rejected, a locked Keychain would leave the instance down after the person logs in.
- A class plugins throw and core checks with `instanceof`: rejected, plugins may not import core's runtime code (ADR 0001).
