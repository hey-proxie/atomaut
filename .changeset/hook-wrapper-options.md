---
"atomaut": patch
---

The ticket hook now sees a refused command behind a wrapper's options (`time -p`, `env -a NAME`, `timeout -k 5 10`, `npx -y`) or a wrapper named by its path, and a long chain of wrappers no longer stalls it, in that pattern or in the shell reader.
