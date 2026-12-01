---
'@quazardous/vanilla-yamleditor': minor
---

Secret fields. A string marked `format: 'password'` or `writeOnly: true` is, in the tree and form views, a masked input that starts empty: the value in place (or a server's marker) is never put in it, and left empty it changes nothing. A secret that holds a value shows a mask, so a set secret is told from an empty one; an empty one shows its help (`x-placeholder`, else `description`). `secretMask` picks it: a built-in one (`'full'`, the default, `••••••••`; `'api'`, `foo-••••••••`; `'none'`), a function `(value, path)`, or masks by path (`{ 'api.token': 'api', 'stores.*.password': 'full' }`). `secretMasks` and `resolveSecretMask` are exported.

- Seeing a value in place, on the host's terms: `canReveal`, `revealSecret(path)`, `revealTimeout` (default 30 s), and `onReveal(path)` for a log. The value shows in that field only and never enters the document.
- The diff masks secrets on both sides: `secretPaths`, and, when given, the secrets a `schema` marks (`createYamlDiff` props, `diffYaml(a, b, options)`). A changed secret shows as `•••••• (changed)`.
- New in the main entry: `isSecret(schema)`, `secretPaths(schema, value)`, and `maskSecrets(original, modified, options)` for a host that draws its own diff (no diff code needed).
