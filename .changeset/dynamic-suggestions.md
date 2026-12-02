---
'@quazardous/vanilla-yamleditor': minor
---

Dynamic suggestions: a field with `x-suggest: "<source>"` asks the new `suggest` prop, `(source, { path, prefix, document }) => Promise<values>`, on focus and after a pause in the typing; only the last answer counts, a failure goes to `onError`. Merged after the schema's list, each value once. The schema's list is `x-suggestions`, else `examples`: a field with `examples` and no `x-suggestions` now offers them (as qdadm's form does).
