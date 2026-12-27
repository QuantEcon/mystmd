---
'myst-cli': minor
'myst-frontmatter': minor
---

ipynb export: a link to another page of the project is no longer written as its website path, which leads nowhere in a notebook. It points at the page on the website when `settings.myst_to_ipynb.site_url` is set, as do references to other pages, and is otherwise written as text.
