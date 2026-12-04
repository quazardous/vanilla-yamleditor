/**
 * The tree and form modes: the document as nested entries, in two looks.
 *
 * - tree: technical, close to the YAML itself: the real keys, `key: value` on
 *   one line, values coloured by type and edited in place, `{n}` / `[n]` on the
 *   collections, comments as `# …` on the line.
 * - form: a form: schema titles as labels, help under each field, framed inputs.
 *
 * The schema, when there is one, gives each value its control (select for an
 * enum, checkbox, number with bounds, text or textarea); without one the
 * values' own types do. Every gesture is an edit of the text (see model.ts), so
 * comments and formatting stay.
 */
import { addItem, addKey, commentAt, cssPath, deleteAt, isAliasAt, pathKey, renameKey, setValue, type ParsedYaml, type YamlPath } from './model'
import { choicesOf, defaultFor, isSecret, namedKeys, schemaAt as schemaAtIn, typesOf, valueType, type JsonSchema, type JsonSchemaType } from './schema'
import { decorationElement, type YamlDecoration } from './decorations'
import { attachKeyPicker } from './key-picker'
import { mergeSuggestions, schemaSuggestions, suggestSource, SuggestRequest, type SuggestionItem, type YamlSuggestion } from './suggestions'

export interface TreeLabels {
  addItem: string
  addKey: string
  newKey: string
  remove: string
  /** The tooltip on a required entry's key: why it has no remove button. */
  requiredEntry: string
  rename: string
  empty: string
  alias: string
  count: (n: number) => string
  /** A secret field's placeholder, when its schema gives none. */
  secretPlaceholder: string
  /** Show or hide what was typed in a secret field. */
  secretShow: string
  secretHide: string
  /** Show a secret's current value (canReveal). */
  secretReveal: string
  secretRevealFailed: string
  /** A secret that holds a value: its state, next to the mask. */
  secretSet: string
  /** Replace a set secret, and give up replacing it. */
  secretReplace: string
  secretCancel: string
  /** The input of a secret being replaced. */
  secretNew: string
  /** Under it, once a value is typed. */
  secretWillReplace: string
}

export type TreeVariant = 'tree' | 'form'

export interface TreeProblem {
  message: string
  severity: 'error' | 'warning'
}

const problemEl = (pb: TreeProblem, cls = '') =>
  el('div', `vye-problem${pb.severity === 'warning' ? ' vye-problem-warning' : ''}${cls}`, { role: pb.severity === 'warning' ? 'status' : 'alert' }, pb.message)

export interface TreeContext {
  variant: TreeVariant
  parsed: ParsedYaml
  schema?: JsonSchema
  /** Problems by path key; warnings do not mark the entry invalid. */
  problems: Map<string, TreeProblem[]>
  readOnly: boolean
  labels: TreeLabels
  /** Turn a schema `title` into the text shown (i18n tokens). */
  translate: (text: string) => string
  /** Apply an edit to the current text. */
  edit: (change: (text: string) => string) => void
  /** What a secret field shows when the document holds a value (never the value itself, unless the host says so); null: nothing. */
  secretMask: (value: unknown, path: YamlPath) => string | null
  /** Secrets may be revealed in place (canReveal): how to fetch one, and for how long. */
  reveal?: { fetch: (path: YamlPath) => Promise<string>; timeout: number; onReveal?: (path: YamlPath) => void }
  /** The host's sources (`x-suggest`): ask one for a field; null without the `suggest` prop. */
  suggest?: (source: string, path: YamlPath, prefix: string) => Promise<YamlSuggestion[]> | YamlSuggestion[]
  /** A source that failed. */
  onError?: (error: Error) => void
  /** The host's decorations, by path key: icons after the key. */
  decorations?: Map<string, YamlDecoration[]>
  /** The tree: the remove button right after the value (default) or before the key. The form keeps it at the end of the line. */
  removeButton?: 'after' | 'before'
}

type Attrs = Record<string, string | boolean | number | undefined>

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, attrs: Attrs = {}, text?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (cls) node.className = cls
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue
    node.setAttribute(k, v === true ? '' : String(v))
  }
  if (text !== undefined) node.textContent = text
  return node
}

/**
 * An input as wide as its text (or its placeholder), following the typing. An
 * empty one keeps a useful width and a class (`vye-blank`) that draws its frame.
 */
function fitWidth(input: HTMLInputElement) {
  const fit = () => {
    const blank = input.value === ''
    const chars = blank ? Math.min(Math.max(input.placeholder.length, 10), 40) : Math.max(input.value.length, 1)
    input.style.width = `calc(${chars}ch + 0.6rem)`
    input.classList.toggle('vye-blank', blank)
  }
  fit()
  input.addEventListener('input', fit)
}

/** The schema's first example, as an input's placeholder. */
const example = (schema: JsonSchema | undefined) => (schema?.examples?.length ? String(schema.examples[0]) : undefined)


let datalistSeq = 0


const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isCollection = (v: unknown) => v !== null && typeof v === 'object'

/** Default depth shown open; deeper collections start folded. */
const OPEN_DEPTH = 4

export class TreeMode {
  readonly root: HTMLElement
  private ctx!: TreeContext
  /** Folding the user chose, by path key: true = open. */
  private open = new Map<string, boolean>()
  /** What the user typed in secret fields, by path key: shown again (masked) while the document holds it. */
  private secretTyped = new Map<string, string>()
  /** Secrets being replaced, by path key: the value the document held when Replace was clicked (put back by Cancel). */
  private secretReplace = new Map<string, unknown>()
  /** The timers of revealed secrets, cleared on every redraw. */
  private timers = new Set<ReturnType<typeof setTimeout>>()
  /** The host's suggestions being asked: their answers no longer count after a redraw. */
  private requests = new Set<SuggestRequest>()
  /** The entry an add creates (its path key): it gets the focus on the redraw the add makes. */
  private focusNext: string | null = null

  constructor(parent: HTMLElement) {
    this.root = el('div', 'vye-tree', { role: 'tree' })
    parent.appendChild(this.root)
  }

  /** The schema at a path, its variants picked from the document's value. */
  private schemaAt(path: YamlPath): JsonSchema | undefined {
    return schemaAtIn(this.ctx.schema, path, this.ctx.parsed.value)
  }

  /** Read only here: the whole editor, or a `readOnly` schema on the path or above it. */
  private locked(path: YamlPath): boolean {
    if (this.ctx.readOnly) return true
    for (let depth = path.length; depth >= 0; depth--) if (this.schemaAt(path.slice(0, depth))?.readOnly) return true
    return false
  }

  render(ctx: TreeContext): void {
    this.ctx = ctx
    this.root.className = `vye-tree vye-view-${ctx.variant}`
    // Keep the focus on the same control across the redraw
    const active = document.activeElement as HTMLElement | null
    const focus = active && this.root.contains(active) ? { path: active.closest<HTMLElement>('[data-path]')?.dataset.path, role: active.dataset.role } : null

    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    for (const request of this.requests) request.cancel()
    this.requests.clear()
    this.root.replaceChildren()
    // Problems on the document itself
    for (const pb of ctx.problems.get('') ?? []) this.root.appendChild(problemEl(pb, ' vye-problem-root'))
    const value = ctx.parsed.value
    if (ctx.parsed.doc.contents == null) {
      // An empty document (or only comments): a way to start it, not a `null` field
      this.root.appendChild(this.renderEmpty(this.schemaAt([])))
    } else if (isCollection(value)) {
      this.root.appendChild(this.renderChildren(value, [], this.schemaAt([])))
    } else {
      this.root.appendChild(this.renderEntry(null, value, [], this.schemaAt([]), false))
    }

    if (focus?.path !== undefined) {
      const row = this.root.querySelector<HTMLElement>(`[data-path="${cssPath(focus.path)}"]`)
      row?.querySelector<HTMLElement>(focus.role ? `[data-role="${focus.role}"]` : 'input, select, textarea, button')?.focus()
    }
    if (this.focusNext !== null) {
      // A new entry: its first empty field (a required key to fill), else its first field
      const row = this.root.querySelector<HTMLElement>(`[data-path="${cssPath(this.focusNext)}"]`)
      const fields = [...(row?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>('[data-role="value"]:not(:disabled), [data-role="key"]') ?? [])]
      const target = fields.find((f) => !(f instanceof HTMLSelectElement) && f.type !== 'checkbox' && f.value === '') ?? fields[0]
      target?.focus()
    }
  }

  /** Make an add, then focus the entry it creates at `path`. */
  private add(path: YamlPath, change: (text: string) => string): void {
    this.focusNext = pathKey(path)
    try {
      this.ctx.edit(change)
    } finally {
      // The redraw (if the edit went through) happened in edit()
      this.focusNext = null
    }
  }

  private renderChildren(value: unknown, path: YamlPath, schema: JsonSchema | undefined): HTMLElement {
    const list = el('div', 'vye-children', { role: 'group' })
    const { labels } = this.ctx
    const readOnly = this.locked(path)
    if (Array.isArray(value)) {
      value.forEach((item, i) => {
        const child = this.schemaAt([...path, i])
        list.appendChild(this.renderEntry(i, item, [...path, i], child, !readOnly && !child?.readOnly))
      })
      if (!readOnly && (schema?.maxItems === undefined || value.length < schema.maxItems)) {
        const add = el('button', 'vye-add', { type: 'button', 'data-role': 'add' }, `+ ${labels.addItem}`)
        const at = [...path, value.length]
        add.addEventListener('click', () => this.add(at, (t) => addItem(t, path, defaultFor(schema?.items, this.ctx.schema))))
        list.appendChild(el('div', 'vye-add-row', { 'data-path': pathKey(path) })).appendChild(add)
      }
    } else if (isObject(value)) {
      const required = new Set(schema?.required ?? [])
      for (const [key, item] of Object.entries(value)) {
        const declared = !!schema?.properties?.[key]
        const child = this.schemaAt([...path, key])
        const fixed = readOnly || !!child?.readOnly
        list.appendChild(this.renderEntry(key, item, [...path, key], child, fixed ? false : required.has(key) ? 'required' : true, !declared && !fixed))
      }
      if (!readOnly) list.appendChild(this.renderAddKey(value, path, schema))
    }
    if (!list.children.length) list.appendChild(el('div', 'vye-empty', {}, labels.empty))
    return list
  }

  /** An empty document: start a map (keys) or, when the schema wants one, a list. */
  private renderEmpty(schema: JsonSchema | undefined): HTMLElement {
    const list = el('div', 'vye-children', { role: 'group' })
    list.appendChild(el('div', 'vye-empty', {}, this.ctx.labels.empty))
    if (this.ctx.readOnly) return list
    const types = typesOf(schema)
    if (!types.length || types.includes('object')) list.appendChild(this.renderAddKey({}, [], schema))
    if (!types.length || types.includes('array')) {
      const add = el('button', 'vye-add', { type: 'button', 'data-role': 'add' }, `+ ${this.ctx.labels.addItem}`)
      add.addEventListener('click', () => this.add([0], (t) => addItem(t, [], defaultFor(schema?.items, this.ctx.schema))))
      list.appendChild(el('div', 'vye-add-row', { 'data-path': '' })).appendChild(add)
    }
    return list
  }

  /** The schema's missing properties as buttons, and a free key field when other keys are allowed. */
  private renderAddKey(value: Record<string, unknown>, path: YamlPath, schema: JsonSchema | undefined): HTMLElement {
    const row = el('div', 'vye-add-row', { 'data-path': pathKey(path) })
    for (const [key, prop] of Object.entries(schema?.properties ?? {})) {
      if (key in value) continue
      // tree: the key itself, its title on hover; form: the title
      const title = this.ctx.translate(prop.title ?? key)
      const technical = this.ctx.variant === 'tree'
      const btn = el('button', 'vye-add', { type: 'button', 'data-role': `add:${key}`, title: technical && title !== key ? title : undefined }, `+ ${technical ? key : title}`)
      btn.addEventListener('click', () => this.add([...path, key], (t) => addKey(t, path, key, defaultFor(prop, this.ctx.schema))))
      row.appendChild(btn)
    }
    // A free key: where the schema allows other keys (explicitly, when it declares properties)
    const extra = schema?.additionalProperties
    // The names the schema gives (properties, propertyNames' enum) still absent: offered while typing a key
    const named = this.ctx.schema ? namedKeys(schema, this.ctx.schema, Object.keys(value)) : []
    const listed = named.some((n) => !n.declared)
    const freeKeys = schema?.properties ? extra === true || typeof extra === 'object' || (listed && extra !== false) : extra !== false
    if (freeKeys) {
      const input = el('input', 'vye-new-key', { type: 'text', placeholder: this.ctx.labels.newKey, 'aria-label': this.ctx.labels.newKey, 'data-role': 'new-key' })
      const btn = el('button', 'vye-add', { type: 'button', 'data-role': 'add-key' }, `+ ${this.ctx.labels.addKey}`)
      const add = () => {
        const key = input.value.trim()
        if (!key || key in value) return input.focus()
        const own = schema?.properties?.[key] ?? (typeof extra === 'object' ? extra : undefined)
        this.add([...path, key], (t) => addKey(t, path, key, defaultFor(own, this.ctx.schema)))
      }
      btn.addEventListener('click', add)
      // The names still absent, as a list shown on focus (before the Enter below: a chosen name is added)
      const field = el('span', 'vye-new-key-field')
      field.appendChild(input)
      if (named.length) attachKeyPicker(input, field, named.map((n) => ({ key: n.key, title: n.title ? this.ctx.translate(n.title) : undefined })), add)
      input.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), add()))
      row.append(field, btn)
    }
    return row
  }

  private renderEntry(key: string | number | null, value: unknown, path: YamlPath, schema: JsonSchema | undefined, removable: boolean | 'required', renamable = false): HTMLElement {
    const { problems, labels, translate, parsed } = this.ctx
    const id = pathKey(path)
    const messages = problems.get(id) ?? []
    const flag = messages.some((pb) => pb.severity === 'error') ? ' vye-invalid' : messages.length ? ' vye-warned' : ''
    const row = el('div', `vye-entry${flag}`, { 'data-path': id, role: 'treeitem' })
    const head = el('div', 'vye-entry-head')
    row.appendChild(head)
    // A click on the line (the key, the colon, the space after) goes to its field
    head.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('input, select, textarea, button, label, a, .vye-decos')) return
      head.querySelector<HTMLElement>(':scope > [data-role="value"]:not(:disabled), :scope > .vye-bool input:not(:disabled)')?.focus()
    })

    const collection = isCollection(value)
    const isOpen = this.open.get(id) ?? path.length < OPEN_DEPTH
    if (collection) {
      row.setAttribute('aria-expanded', String(isOpen))
      const toggle = el('button', 'vye-toggle', { type: 'button', 'aria-label': String(key ?? ''), 'data-role': 'toggle' }, isOpen ? '▾' : '▸')
      toggle.addEventListener('click', () => {
        this.open.set(id, !isOpen)
        this.render(this.ctx)
      })
      head.appendChild(toggle)
    }

    const technical = this.ctx.variant === 'tree'
    if (technical && !collection) head.appendChild(el('span', 'vye-toggle-space'))

    // The remove button: in the tree, next to the entry (after its value, or before its key); in the form, at the end of the line
    const place = technical ? (this.ctx.removeButton === 'before' ? 'before' : 'after') : 'end'
    let remove: HTMLButtonElement | null = null
    if (removable === true) {
      remove = el('button', `vye-remove vye-remove-${place}`, { type: 'button', 'aria-label': labels.remove, title: labels.remove, 'data-role': 'remove' }, '×')
      remove.addEventListener('click', () => this.ctx.edit((t) => deleteAt(t, path)))
      if (place === 'before') head.appendChild(remove)
    } else if (place === 'before' && key !== null) {
      // The keys stay aligned
      head.appendChild(el('span', 'vye-remove-space'))
    }

    if (key !== null) {
      if (renamable && typeof key === 'string') {
        const input = el('input', 'vye-key vye-key-input', { type: 'text', value: key, 'aria-label': labels.rename, 'data-role': 'key' })
        input.addEventListener('change', () => {
          const next = input.value.trim()
          if (!next || next === key) return void (input.value = key)
          this.ctx.edit((t) => renameKey(t, path.slice(0, -1), key, next))
        })
        if (technical) fitWidth(input)
        head.appendChild(input)
      } else if (technical) {
        // The real key; the schema's title and help on hover
        const help = [schema?.title, schema?.description].filter(Boolean).map((t) => translate(t!)).join(' — ')
        head.appendChild(el('span', `vye-key${typeof key === 'number' ? ' vye-index' : ''}${schema?.deprecated ? ' vye-deprecated' : ''}`, { title: help || undefined }, String(key)))
      } else {
        const text = typeof key === 'number' ? `${key}` : translate(schema?.title ?? key)
        head.appendChild(el('span', `vye-key${typeof key === 'number' ? ' vye-index' : ''}${schema?.deprecated ? ' vye-deprecated' : ''}`, { title: typeof key === 'string' ? key : undefined }, text))
      }
      // A required entry has no remove button: its key says why
      if (removable === 'required') {
        const keyEl = head.lastElementChild as HTMLElement
        keyEl.title = [keyEl.title, labels.requiredEntry].filter(Boolean).join(' — ')
        keyEl.classList.add('vye-key-required')
      }
      if (technical) head.appendChild(el('span', 'vye-colon', {}, ':'))
    }
    const decorations = this.ctx.decorations?.get(id)
    if (decorations?.length) {
      const box = head.appendChild(el('span', 'vye-decos'))
      for (const decoration of decorations) box.appendChild(decorationElement(decoration))
    }

    if (isAliasAt(parsed.doc, path)) {
      head.appendChild(el('span', 'vye-alias', { title: labels.alias }, JSON.stringify(value)))
    } else if (collection) {
      const count = Array.isArray(value) ? value.length : Object.keys(value as object).length
      const summary = technical ? (Array.isArray(value) ? `[${count}]` : `{${count}}`) : labels.count(count)
      head.appendChild(el('span', 'vye-count', { title: technical ? labels.count(count) : undefined }, summary))
    } else {
      const control = head.appendChild(this.renderControl(value, path, schema))
      // A multi-line value: the key on its first line, not in the middle
      if (control instanceof HTMLTextAreaElement) head.classList.add('vye-entry-head-multiline')
    }

    if (remove && place !== 'before') head.appendChild(remove)

    const comment = commentAt(parsed.doc, path)
    if (technical) {
      // After the value and its remove button
      if (comment) head.appendChild(el('span', 'vye-comment', {}, comment.split('\n').map((line) => `# ${line}`).join(' ')))
    } else {
      // A set secret: its x-placeholder goes to the help (the input shows another one, or none)
      const note = isSecret(schema) && !collection && schema!['x-placeholder'] && !(value === null || value === undefined || value === '') ? translate(schema!['x-placeholder']) : null
      const hint = [schema?.description ? translate(schema.description) : null, note, comment].filter(Boolean).join(' — ')
      if (hint) row.appendChild(el('div', 'vye-hint', {}, hint))
    }
    for (const pb of messages) row.appendChild(problemEl(pb))

    if (collection && isOpen && !isAliasAt(parsed.doc, path)) row.appendChild(this.renderChildren(value, path, schema))
    return row
  }

  /** The input for a scalar: from the schema, else from the value's type. */
  private renderControl(value: unknown, path: YamlPath, schema: JsonSchema | undefined): HTMLElement {
    const readOnly = this.locked(path)
    const set = (v: unknown) => this.ctx.edit((t) => setValue(t, path, v))
    const types = typesOf(schema)
    const nullable = types.includes('null')
    const type: JsonSchemaType = types.find((t) => t !== 'null') ?? (value === null && !types.length ? 'string' : valueType(value))

    const choices = choicesOf(schema)
    if (choices) {
      const select = el('select', 'vye-input vye-select', { disabled: readOnly, 'data-role': 'value' })
      const current = JSON.stringify(value)
      const technical = this.ctx.variant === 'tree'
      choices.forEach((choice, i) => {
        const raw = choice.value === null ? 'null' : String(choice.value)
        const title = choice.title ? this.ctx.translate(choice.title) : undefined
        // form: the label; tree: the value, its label after it
        const text = !title ? raw : technical ? `${raw} — ${title}` : title
        const opt = el('option', undefined, { value: String(i), title: choice.description ? this.ctx.translate(choice.description) : undefined }, text)
        if (JSON.stringify(choice.value) === current) opt.selected = true
        select.appendChild(opt)
      })
      if (!choices.some((c) => JSON.stringify(c.value) === current)) {
        const opt = el('option', undefined, { value: '', disabled: true }, String(value))
        opt.selected = true
        select.prepend(opt)
      }
      select.addEventListener('change', () => select.value !== '' && set(choices[Number(select.value)].value))
      if (this.ctx.variant === 'tree') select.classList.add(`vye-t-${value === null ? 'null' : valueType(value)}`)
      return select
    }

    if (isSecret(schema) && type === 'string') return this.renderSecret(value, path, schema!, readOnly)

    if (type === 'boolean') {
      const box = el('input', 'vye-input vye-checkbox', { type: 'checkbox', disabled: readOnly, 'data-role': 'value' })
      box.checked = value === true
      box.addEventListener('change', () => set(box.checked))
      if (this.ctx.variant === 'form') return box
      // tree: the value written next to its box
      const label = el('label', 'vye-bool')
      label.append(box, el('span', `vye-t-${value === null ? 'null' : 'boolean'}`, {}, String(value)))
      return label
    }

    if (type === 'number' || type === 'integer') {
      const input = el('input', 'vye-input vye-number', {
        type: 'number',
        value: value === null || value === undefined ? '' : String(value),
        min: schema?.minimum,
        max: schema?.maximum,
        step: schema?.multipleOf ?? (type === 'integer' ? 1 : 'any'),
        disabled: readOnly,
        placeholder: nullable ? 'null' : this.placeholder(schema),
        'data-role': 'value',
      })
      this.suggest(input, schema, path)
      input.addEventListener('change', () => {
        if (input.value.trim() === '') return nullable ? set(null) : void (input.value = String(value ?? ''))
        const n = Number(input.value)
        if (Number.isFinite(n)) set(type === 'integer' ? Math.trunc(n) : n)
      })
      return this.typed(input, value === null ? 'null' : 'number')
    }

    const text = value === null || value === undefined ? '' : String(value)
    const multiline = schema?.format === 'textarea' || text.includes('\n')
    const input = multiline
      ? el('textarea', 'vye-input vye-textarea', { rows: Math.min(Math.max(text.split('\n').length, 2), 12), disabled: readOnly, 'data-role': 'value' })
      : el('input', 'vye-input vye-string', { type: 'text', disabled: readOnly, placeholder: value === null ? 'null' : this.placeholder(schema), 'data-role': 'value' })
    input.value = text
    if (input instanceof HTMLInputElement) this.suggest(input, schema, path)
    input.addEventListener('change', () => {
      if (input.value === '' && (nullable || (value === null && !types.length))) return set(null)
      set(input.value)
    })
    return this.typed(input, value === null ? 'null' : 'string')
  }

  /**
   * The suggestions as a datalist under the input; typing stays free. The
   * schema's (`x-suggestions`, else `examples`), then the host's for an
   * `x-suggest` field, asked on focus and as one types.
   */
  private suggest(input: HTMLInputElement, schema: JsonSchema | undefined, path: YamlPath): void {
    if (input.disabled) return
    const own = schemaSuggestions(schema)
    const source = suggestSource(schema)
    const ask = source ? this.ctx.suggest : undefined
    if (!mergeSuggestions(own).length && !ask) return
    const list = el('datalist', 'vye-suggestions', { id: `vye-suggestions-${++datalistSeq}` })
    const fill = (items: SuggestionItem[]) =>
      list.replaceChildren(...items.map((item) => el('option', undefined, { value: item.text, label: item.label, title: item.description })))
    fill(mergeSuggestions(own))
    // In the tree's root: dropped with everything else on the next redraw
    this.root.appendChild(list)
    input.setAttribute('list', list.id)
    if (!ask || !source) return
    const request = new SuggestRequest()
    this.requests.add(request)
    const question = (now: boolean) =>
      request.ask(
        () => ask(source, path, input.value),
        (answer) => list.isConnected && fill(mergeSuggestions(own, answer)),
        (error) => (this.ctx.onError ?? console.warn)(error),
        now,
      )
    input.addEventListener('focus', () => question(true))
    input.addEventListener('input', () => question(false))
  }

  /**
   * A secret. Set (the document holds a value): a line that reads as a value,
   * a lock and the mask (never the value), its state, a button to see the
   * current value (`reveal`, read only, for a while, never written to the
   * document) and one to replace it. Replacing, or empty: a masked input that
   * starts empty; left empty, the document does not change. Cancel puts the
   * value back.
   */
  private renderSecret(value: unknown, path: YamlPath, schema: JsonSchema, readOnly: boolean): HTMLElement {
    const { labels, translate, reveal } = this.ctx
    const id = pathKey(path)
    // The user's own typing, while the document still holds it
    const mine = this.secretTyped.get(id)
    if (mine !== undefined && mine !== value) this.secretTyped.delete(id)
    // A replacement the document no longer matches (changed elsewhere): over
    if (this.secretReplace.has(id) && value !== this.secretReplace.get(id) && !this.secretTyped.has(id)) this.secretReplace.delete(id)
    const hint = schema['x-placeholder'] ?? schema.description
    const help = hint ? translate(hint) : labels.secretPlaceholder
    const isSet = !(value === null || value === undefined || value === '')
    const wrap = el('span', 'vye-secret')
    // tree: the help as the tooltip (the form shows it under the field)
    if (this.ctx.variant === 'tree' && hint) wrap.title = help

    const button = (cls: string, role: string, text: string, title: string) =>
      el('button', cls, { type: 'button', 'data-role': role, title, 'aria-label': title }, text)

    const drawSet = () => {
      wrap.replaceChildren()
      wrap.className = 'vye-secret vye-secret-set'
      wrap.dataset.secret = 'set'
      const mask = this.ctx.secretMask(value, path)
      const shown = el('span', 'vye-secret-shown', { 'data-role': 'secret-shown' }, mask ? `🔒 ${mask}` : '🔒')
      wrap.append(shown, el('span', 'vye-secret-state', { 'data-role': 'secret-state' }, labels.secretSet))
      if (reveal) {
        const btn = button('vye-secret-toggle', 'secret-toggle', '👁', labels.secretReveal)
        btn.setAttribute('aria-pressed', 'false')
        let timer: ReturnType<typeof setTimeout> | undefined
        const hide = () => {
          if (timer) clearTimeout(timer), this.timers.delete(timer)
          timer = undefined
          shown.textContent = mask ? `🔒 ${mask}` : '🔒'
          wrap.classList.remove('vye-secret-revealed')
          btn.title = labels.secretReveal
          btn.setAttribute('aria-label', labels.secretReveal)
          btn.setAttribute('aria-pressed', 'false')
        }
        btn.addEventListener('click', async () => {
          if (timer) return hide()
          btn.disabled = true
          let secret: string
          try {
            secret = await reveal.fetch(path)
          } catch {
            btn.disabled = false
            btn.title = labels.secretRevealFailed
            return
          }
          btn.disabled = false
          // Redrawn meanwhile: this line is gone
          if (!btn.isConnected) return
          reveal.onReveal?.(path)
          shown.textContent = secret
          wrap.classList.add('vye-secret-revealed')
          btn.title = labels.secretHide
          btn.setAttribute('aria-label', labels.secretHide)
          btn.setAttribute('aria-pressed', 'true')
          timer = setTimeout(hide, reveal.timeout)
          this.timers.add(timer)
        })
        wrap.appendChild(btn)
      }
      if (!readOnly) {
        const replace = button('vye-secret-action', 'secret-replace', labels.secretReplace, labels.secretReplace)
        replace.addEventListener('click', () => {
          this.secretReplace.set(id, value)
          drawInput(true)
        })
        wrap.appendChild(replace)
      }
    }

    const drawInput = (focus = false) => {
      wrap.replaceChildren()
      const replacing = this.secretReplace.has(id)
      wrap.className = `vye-secret${replacing ? ' vye-secret-replacing' : ''}`
      wrap.dataset.secret = replacing ? 'replacing' : isSet ? 'set' : 'empty'
      const input = el('input', 'vye-input vye-string vye-secret-input', {
        type: 'password',
        autocomplete: 'new-password',
        spellcheck: 'false',
        disabled: readOnly,
        placeholder: replacing ? labels.secretNew : help,
        'data-role': 'value',
      })
      input.value = this.secretTyped.get(id) ?? ''
      input.addEventListener('change', () => {
        if (input.value === '') return
        this.secretTyped.set(id, input.value)
        this.ctx.edit((t) => setValue(t, path, input.value))
      })
      wrap.appendChild(this.ctx.variant === 'form' ? input : this.fitSecret(input))

      const btn = button('vye-secret-toggle', 'secret-toggle', '👁', labels.secretShow)
      const label = () => {
        const text = input.type === 'text' ? labels.secretHide : labels.secretShow
        btn.title = text
        btn.setAttribute('aria-label', text)
        btn.setAttribute('aria-pressed', String(input.type === 'text'))
        btn.disabled = input.value === ''
      }
      btn.addEventListener('click', () => {
        input.type = input.type === 'password' ? 'text' : 'password'
        label()
      })
      if (!readOnly) wrap.appendChild(btn)

      if (replacing) {
        const cancel = button('vye-secret-action', 'secret-cancel', labels.secretCancel, labels.secretCancel)
        cancel.addEventListener('click', () => {
          const original = this.secretReplace.get(id)
          this.secretReplace.delete(id)
          this.secretTyped.delete(id)
          // The value typed is in the document: put the one before back (the redraw follows)
          if (original !== value) this.ctx.edit((t) => setValue(t, path, original))
          else drawSet()
        })
        wrap.appendChild(cancel)
        const note = el('span', 'vye-secret-note', { 'data-role': 'secret-note' }, labels.secretWillReplace)
        wrap.appendChild(note)
        const update = () => (note.hidden = input.value === '')
        input.addEventListener('input', update)
        update()
      }
      input.addEventListener('input', label)
      label()
      if (focus) input.focus()
    }

    // Set and not being replaced: the line; typed here (the document holds what the user typed): the input
    if (isSet && !this.secretReplace.has(id) && !this.secretTyped.has(id)) drawSet()
    else drawInput()
    return wrap
  }

  /** tree: a secret input coloured as a string, as wide as its text. */
  private fitSecret(input: HTMLInputElement): HTMLInputElement {
    input.classList.add('vye-t-string')
    fitWidth(input)
    return input
  }

  /** tree: the value coloured by its type, and an input as wide as its text. */
  /** An empty field's placeholder: the first example, else `x-placeholder`; in the tree also the description, else the title (the form shows them already). */
  private placeholder(schema: JsonSchema | undefined): string | undefined {
    const own = example(schema)
    if (own !== undefined) return own
    const text = schema?.['x-placeholder'] ?? (this.ctx.variant === 'tree' ? (schema?.description ?? schema?.title) : undefined)
    return text ? this.ctx.translate(text) : undefined
  }

  private typed(input: HTMLInputElement | HTMLTextAreaElement, type: string): HTMLElement {
    if (this.ctx.variant === 'form') return input
    input.classList.add(`vye-t-${type}`)
    if (input instanceof HTMLInputElement) fitWidth(input)
    return input
  }

  destroy(): void {
    for (const timer of this.timers) clearTimeout(timer)
    for (const request of this.requests) request.cancel()
    this.root.remove()
  }
}
