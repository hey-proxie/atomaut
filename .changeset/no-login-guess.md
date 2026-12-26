---
"atomaut": patch
---

The acceptance check no longer refuses a test because something it imports could call `gh`, and no longer reads a `// no-token:` comment. A test that really calls `gh` fails when it runs, and the failed line says the job has no login. A bare `gh` line and `pnpm run <script>` for a program that calls `gh` are refused as before.
