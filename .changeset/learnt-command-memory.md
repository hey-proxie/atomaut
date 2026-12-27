---
"atomaut": minor
---

`atomaut budget run` learns a command's memory by its repository and words, whatever `--name` a run gives it, and uses it when no `--memory` is given. A command stopped for memory raises the figure for the next try, its message names that figure, and the run's Timeline says it was stopped for memory. Its failed scope is cleared. A named `--memory` now always wins over what was measured.
