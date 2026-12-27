ADR 0036 gets a section "Measured on agents": the break check of HEY-501 read on `agents` on release v0.491.1. No code changes.

The first command recomputes the section's cores figure from the six journal lines of the copies that overlap the window (end time, CPU seconds, wall seconds) and holds it to at least half of the 5 jobs and at most 1.1 times them. The second finds that figure in the section.

Acceptance:
```bash
python3 -c 'from datetime import datetime as d; at = lambda c: d.fromisoformat("2026-12-27T" + c + "+00:00").timestamp(); copies = [("20:08:01.037254", 23.774, 30.127), ("20:08:42.051614", 26.198, 40.922), ("20:08:43.423738", 27.102, 42.286), ("20:08:43.864526", 27.274, 42.704), ("20:08:44.039498", 26.975, 42.864), ("20:08:38.894892", 25.116, 37.710)]; start = at("20:07:52.860"); cores = sum(cpu * max(0, min(at(end), start + 30) - max(at(end) - wall, start)) / wall for end, cpu, wall in copies) / 30; jobs, allowance = 5, 1.1; print(round(cores, 3)); assert round(cores, 2) == 2.54 and jobs / 2 <= cores <= allowance * jobs'
grep -A12 '^## Measured on agents' docs/adr/0036-a-scope-is-held-to-its-cores-by-a-quota.md | grep -F '2.54 in the heaviest 30 s window'
```
