---
"atomaut": patch
---

A worker's AI program gets its turn on a processor before tests and builds, of its own run and of other runs. Each new run's bare commands run in a scope of their own beside the run's, at a check's CPU weight, while the run's own scope has the highest weight and up to 4 cores. A reviewer's scope gets one core more. Runs already going are left as they are.
