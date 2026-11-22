---
'myst-cli': patch
---

An embed of a cell (`{embed}`, `![](#label)` or `{figure} #label`) now shows the cell's output, open, when its own page removes it with the `remove-output` tag or folds it with `hide-output`, and the embedded image is written to the build. The same holds for an output embedded by its own identifier (`#label-outputs-0`). A matplotlib string such as `[<matplotlib.lines.Line2D at 0x…>]` is now filtered from a removed output too, so it does not show where the output is embedded; with the default `output_matplotlib_strings: remove-warn` (or `remove`, `remove-error`) there is no message for it on its own page, and under `warn` or `error`, which keep the string, it is still reported. Removed code and removed cells stay removed, and the source page is unchanged.
