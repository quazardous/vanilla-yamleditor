[README](../README.md) · [Editor](editor.md) · [Schema](schema.md) · [Diff](diff.md) · [Scripting](scripting.md) · [Theming](theming.md) · [Linked views](linked-views.md)

# Schema

A subset of JSON Schema, enough for configuration files:

- `type` (one or a list, `'null'` included), `enum`, `const`, `default`;
- `title` and `description`, which become the label and the help (in the tree: a tooltip on the key);
- `minimum`, `maximum`, `exclusiveMinimum`, `exclusiveMaximum`, `multipleOf`;
- `minLength`, `maxLength`, `pattern`, and `format: 'textarea'`;
- `properties`, `required` and `additionalProperties`. With a schema as `additionalProperties`, the map takes any key, each value shaped by that schema (stores by name, for instance);
- `items`, `minItems`, `maxItems`;
- `readOnly` (the value is shown, not editable, and the entry cannot be removed or renamed; it applies below it too), `deprecated` (struck through, and a warning while the entry is there), `examples` (the first one as the input's placeholder);
- local `$ref` (`#/$defs/…`, `#/definitions/…`);
- `x-suggestions`: values offered while typing in a text or number field (a native datalist); the input stays free, unlike `enum`;
- secrets: `format: 'password'` or `writeOnly: true`, see below.

**Secrets.** A string marked `format: 'password'` or `writeOnly: true` (a password, an API token) is a masked input (`autocomplete="new-password"`) that **starts empty**: the value in place, or a marker your server puts there (`«secret»`), is never put in it.

- **Set or not, at a glance.** When the document holds a value, the field shows a mask in its place: `••••••••` by default, the same for any value. An empty secret (`null`, `""`) shows its help instead: the schema's `x-placeholder` (« set on 2026-11-20; unchanged if empty »), else its `description`, else `labels.secretPlaceholder`; with a mask, that help is the field's tooltip and, in the form, under it.
- **Choose the mask** with `secretMask`:
  - a built-in one (`secretMasks`): `'full'`, the default, the same dots for any value; `'api'`, an API key's letters-only prefix then the dots (`foo-••••••••`, `sk_live_••••••••`; no prefix, or one that would be most of the value: the dots); `'none'`, no mask (the help shows, as if empty);
  - a function `(value, path) => string | null` (null: no mask). It gets the value in place and what it returns is in the page, so keep it from telling the secret;
  - masks **by path**: `*` is any key or index, the exact path wins, then the pattern with the fewest `*`; a secret no path matches gets `'full'`.

```js
secretMask: 'api'
secretMask: { 'api.token': 'api', 'stores.*.password': 'full', 'webhooks[*].secret': (v) => (v ? '[set]' : null) }
```

- Left empty, the field changes nothing. A value typed in it replaces the one in the document; the field keeps it, masked, and its 👁 button shows or hides what was typed.
- The text view shows the document as it is: the marker, or a value typed in the form, since that is what gets saved.
- **Seeing the value in place** is up to the host and off by default. With `canReveal: true` and `revealSecret: (path) => Promise<string>` (the host checks the user's right and serves the value), the 👁 button of an empty secret field asks for the value and shows it in that field only, read only, for `revealTimeout` ms (default 30000) or until the next click. One secret at a time, each by a click. The value never enters the document: no edit, no `onChange`, nothing in the text view. `onReveal(path)` tells the host after each reveal (the path, never the value), for its log.

```js
createYamlEditor({ target, props: {
  content, schema,
  canReveal: user.isAdmin,
  revealSecret: (path) => api.get(`/secret?key=${path.join('.')}`).then((r) => r.value),
  onReveal: (path) => audit('reveal', path),
} })
```

- **In the text view**, a secret's value from the host is drawn as a lock and its mask (`🔒 ••••••••`), dashed, with `labels.secretText` as tooltip: the value is not in the page and the cursor steps over it. A click selects it, typing replaces it; a value typed here (in any view) shows as typed, underlined dashed, until the host gives a new text (`content`, `setContent`). The value stays in the editor's text, so copying the selection copies it.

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
