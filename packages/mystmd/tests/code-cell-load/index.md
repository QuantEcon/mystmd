---
kernelspec:
  name: python3
  display_name: Python 3
execute:
  cache: false
---

The first cell's source is read from `_static/greet.py`; the second uses what it defined.

```{code-cell} python3
:load: _static/greet.py
```

```{code-cell} python3
with open("output-load.txt", "w") as f:
    f.write(greet("mystmd"))
```
