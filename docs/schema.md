[README](../README.md) · [Editor](editor.md) · [Schema](schema.md) · [Diff](diff.md) · [Scripting](scripting.md) · [Theming](theming.md) · [Linked views](linked-views.md)

# Schema

A subset of JSON Schema, enough for configuration files:

- `type` (one or a list, `'null'` included), `enum`, `const`, `default`;
- `title` and `description`, which become the label and the help (in the tree: a tooltip on the key);
- `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`;
- `minLength`, `maxLength`, `pattern`, and `format: 'textarea'`;
- `properties`, `required` and `additionalProperties`. With a schema as `additionalProperties`, the map takes any key, each value shaped by that schema (stores by name, for instance);
- `propertyNames`: the keys' own schema (`enum`, `const`, `pattern`, `minLength`, `maxLength`). A key it does not allow is a schema error on that key (`schemaMessages.propertyName`); a declared property is always allowed. Its `enum` (or `const`) names the keys of a table whose keys come from a closed list: they are offered when adding a key, in the text (completion) and in the tree and form (the new key field's list: it opens on focus or click with every name still absent, with its `x-enumLabels` label beside it, filters as you type, ↑ ↓ and Enter or a click add one, Escape closes it; the field stays free), each with `additionalProperties` as its value's schema:

  ```json
  { "type": "object", "additionalProperties": { "type": "string" }, "propertyNames": { "enum": ["chronopost", "dpd", "ups"] } }
  ```
- `items`, `minItems`, `maxItems`;
- `readOnly` (the value is shown, not editable, and the entry cannot be removed or renamed; it applies below it too), `deprecated` (struck through, and a warning while the entry is there), `examples` (the first one as the input's placeholder, and the values offered when there is no `x-suggestions`, see below);
- local `$ref` (`#/$defs/…`, `#/definitions/…`);
- `x-suggestions`: values offered while typing in a text or number field (a native datalist); the input stays free, unlike `enum`;
- `x-suggest: "<source>"`: values computed by your app while typing, asked from the `suggest` prop (see *Suggestions* below);
- secrets: `format: 'password'` or `writeOnly: true`, see below.

**Secrets.** A string marked `format: 'password'` or `writeOnly: true` (a password, an API token). The value in place, or a marker your server puts there (`«secret»`), is never put in the page.

- **Set**: when the document holds a value, the form and the tree show it as a value, not as an input: a line with 🔒 and the mask (`••••••••` by default, the same for any value), then its state (`labels.secretSet`, « set »), the 👁 button when the host allows a reveal (below) and **Replace** (`labels.secretReplace`; not in a read-only editor). The help (the schema's `x-placeholder`, else its `description`) is under it in the form, its tooltip in the tree.
- **Replace** opens a masked input (`autocomplete="new-password"`) that starts empty, with `labels.secretNew` (« New value (unchanged if empty) ») as placeholder and **Cancel** (`labels.secretCancel`), which puts the line back, and the value in place if one was typed. Once a value is typed, `labels.secretWillReplace` (« Will replace the current secret ») shows next to it.
- **Empty** (`null`, `""`): the masked input alone, its help as placeholder: the schema's `x-placeholder` (« not set yet »), else its `description`, else `labels.secretPlaceholder`.
- **Choose the mask** with `secretMask`:
  - a built-in one (`secretMasks`): `'full'`, the default, the same dots for any value; `'api'`, an API key's letters-only prefix then the dots (`foo-••••••••`, `sk_live_••••••••`; no prefix, or one that would be most of the value: the dots); `'none'`, no mask (🔒 alone);
  - a function `(value, path) => string | null` (null: no mask). It gets the value in place and what it returns is in the page, so keep it from telling the secret;
  - masks **by path**: `*` is any key or index, the exact path wins, then the pattern with the fewest `*`; a secret no path matches gets `'full'`.

```js
secretMask: 'api'
secretMask: { 'api.token': 'api', 'stores.*.password': 'full', 'webhooks[*].secret': (v) => (v ? '[set]' : null) }
```

- Left empty, the input changes nothing. A value typed in it replaces the one in the document; the input keeps it, masked, and its 👁 button shows or hides what was typed.
- **Seeing the value in place** is up to the host and off by default. With `canReveal: true` and `revealSecret: (path) => Promise<string>` (the host checks the user's right and serves the value), the 👁 button of a set secret asks for the value and shows it in place of the mask, on that line only, for `revealTimeout` ms (default 30000) or until the next click. One secret at a time, each by a click. The value never enters the document: no edit, no `onChange`. `onReveal(path)` tells the host after each reveal (the path, never the value), for its log.

```js
createYamlEditor({ target, props: {
  content, schema,
  canReveal: user.isAdmin,
  revealSecret: (path) => api.get(`/secret?key=${path.join('.')}`).then((r) => r.value),
  onReveal: (path) => audit('reveal', path),
} })
```

- **In the text view**, a secret's value from the host is drawn as a lock and its mask (`🔒 ••••••••`), dashed: the value is not in the page and the cursor steps over it. A click selects it, typing replaces it; a value typed here (in any view) shows as typed, underlined dashed; it is hidden again when it is back to the host's value (Undo) or when the host gives another value there (`content` after a save, `setContent`). The host's echo of what was typed (the same values, written its way) changes nothing, and is not in the undo history. The value stays in the editor's text, so copying the selection copies it. Each secret's line has a marker in the gutter, 🔒, with `labels.secretText` as its tooltip: say there what your app does with a secret (« Kept unless replaced; a removed key comes back »). With `canReveal` and `revealSecret`, the marker is 👁: a click writes the value in the text in place of the mask, as text you can edit; it enters the document (`onChange`), and `onReveal(path)` follows. Hidden again (👁, Escape, `revealTimeout`) while unchanged, the text before comes back (`onChange` again); edited, it stays, as a new value. A refused reveal changes nothing (the marker says so).

`isSecret(schema)` and `secretPaths(schema, value)`, in the main entry, tell which values are secrets. For a diff that never shows them, see [Diff](diff.md#secrets).

**Labelled choices.** A select shows the values of an `enum`, or of a `oneOf` (or `anyOf`) of `const`s with their `title`s, which go through `translate`:

```js
{ oneOf: [{ const: 'amazon:fr', title: 'Amazon France' }, { const: 'soko', title: 'Soko' }] }
{ enum: ['amazon:fr', 'soko'], 'x-enumLabels': ['Amazon France', 'Soko'] } // the same
```

The form shows the titles; the tree shows `amazon:fr — Amazon France`.

**Variants.** `allOf` is merged. `if` / `then` / `else` applies the branch the value takes. A `oneOf` (or `anyOf`) of object schemas uses the branch named by a `discriminator`, as in OpenAPI, or else the first branch the value matches:

```js
{
  type: 'object',
  properties: { name: { type: 'string' } },
  discriminator: { propertyName: 'kind' },
  oneOf: [
    { title: 'Cron', properties: { kind: { const: 'cron' }, schedule: { type: 'string' } }, required: ['schedule'] },
    { title: 'Export', properties: { kind: { const: 'export' }, target: { enum: ['s3', 'ftp'] } }, required: ['target'] },
  ],
}
```

The discriminator becomes a select of the branches (by title); choosing another one shows that branch's fields. A new entry starts in the first branch, with its required keys.

In the tree and the form, a declared property that is missing shows as an "add" button. A required property cannot be removed. A new entry starts from its `default`, or from an empty value of its type that includes its required keys. To get a full validator (Ajv…), pass it as `validator`.

Comments written in the file show as help: under their field in the form, next to the schema's `description`; on their line, as `# …`, in the tree.

## Suggestions

A text or number field offers values while typing (a native datalist); the input stays free, unlike `enum`. They come from:

1. the schema: `x-suggestions` when present, **else** `examples`;
2. then your app, for a field with `x-suggest: "<source>"`: the `suggest` prop is asked `suggest(source, { path, prefix, document })` when the field gets the focus and after a pause in the typing (200 ms). `path` is the field's path in segments, `prefix` what is typed so far, `document` the **whole** document's value, so a source can depend on another field.

The merge: the schema's list first, then the app's answer, each value once (compared as text), the first one kept. An answer is a list of values or of `{ value, label?, description? }` (the label is what the list shows; the value is what goes in the field). Only the answer to the last question counts: a late one is dropped. A source that fails offers only the schema's list and goes to `onError`; typing is never held up. Without the `suggest` prop, `x-suggest` alone offers nothing.

```js
const schema = { type: 'object', properties: { channel: { type: 'string', 'x-suggest': 'channels', 'x-suggestions': ['product.match'] } } }
createYamlEditor({ target, props: { schema, suggest: async (source, { prefix }) => (await fetch(`/api/${source}?q=${encodeURIComponent(prefix)}`)).json() } })
```
