---
"atomaut": patch
---

`break-check` asks the budget for its cores again before each copy, so a check that began on few cores takes more when they come free, and `atomaut budget` no longer says an elastic lease could hold cores that its next ask would not give (HEY-508).
