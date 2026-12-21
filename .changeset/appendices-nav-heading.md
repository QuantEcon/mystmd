---
"myst-cli": patch
---

Book sections: in a book with parts, a `section: appendices` group at the top level of the table of contents (or inside a front matter, chapters or back matter group there) now adds a title-only entry at part level, so the site's navigation and breadcrumb show the appendices as their own group instead of under the last part. Nothing under it changes level, so the appendix pages keep their heading levels and numbering. Books without parts are unchanged, except in a LaTeX or PDF export with `top_level: parts`, where the appendices now get a `\part` of their own.
