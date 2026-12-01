import { describe, it, expect, vi, afterEach } from 'vitest'
import { createYamlEditor, isSecret, maskSecrets as maskFromMain, resolveSecretMask, secretMasks, secretPaths, type JsonSchema, type YamlEditor, type YamlEditorProps } from '../src/index'
import { createYamlDiff, diffYaml, maskSecrets, type YamlDiff } from '../src/diff'

const CONTENT = `# the api
api:
  url: https://example.test
  token: «secret»   # set by the server
  client_secret: s3cr3t-old
`

const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    api: {
      type: 'object',
      properties: {
        url: { type: 'string', title: 'URL' },
        token: { type: 'string', format: 'password', title: 'Token', 'x-placeholder': 'set on 2026-11-20; unchanged if empty' },
        client_secret: { type: 'string', writeOnly: true, description: 'The client secret' },
      },
    },
  },
}

let editor: YamlEditor | null = null
let diff: YamlDiff | null = null
afterEach(() => {
  editor?.destroy()
  diff?.destroy()
  editor = diff = null
  document.body.replaceChildren()
  vi.useRealTimers()
})

function mount(props: YamlEditorProps = {}) {
  const target = document.createElement('div')
  document.body.appendChild(target)
  editor = createYamlEditor({ target, props: { content: CONTENT, schema: SCHEMA, ...props } })
  return { target, editor }
}

const field = (target: HTMLElement, path: string) => target.querySelector<HTMLInputElement>(`[data-path="${path}"] [data-role="value"]`)!
const toggle = (target: HTMLElement, path: string) => target.querySelector<HTMLButtonElement>(`[data-path="${path}"] [data-role="secret-toggle"]`)
function change(input: HTMLInputElement, value: string) {
  input.value = value
  input.dispatchEvent(new Event('input'))
  input.dispatchEvent(new Event('change'))
}
const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('isSecret / secretPaths', () => {
  it('marks format: password and writeOnly', () => {
    expect(isSecret({ type: 'string', format: 'password' })).toBe(true)
    expect(isSecret({ type: 'string', writeOnly: true })).toBe(true)
    expect(isSecret({ type: 'string', format: 'textarea' })).toBe(false)
    expect(isSecret(undefined)).toBe(false)
  })

  it('lists the secret paths of a value', () => {
    expect(secretPaths(SCHEMA, { api: { url: 'u', token: 't', client_secret: 'c' } })).toEqual([
      ['api', 'token'],
      ['api', 'client_secret'],
    ])
    expect(secretPaths(undefined, { a: 1 })).toEqual([])
  })
})

describe('secret masks', () => {
  it('full: the same dots for any value, nothing for an empty one', () => {
    expect(secretMasks.full('x')).toBe('••••••••')
    expect(secretMasks.full('a much longer secret')).toBe('••••••••')
    expect(secretMasks.full('')).toBeNull()
    expect(secretMasks.full(null)).toBeNull()
  })

  it('api: a letters-only prefix, never most of the value', () => {
    expect(secretMasks.api('foo-a1b2c3d4')).toBe('foo-••••••••')
    expect(secretMasks.api('sk_live_9f8e7d6c5b4a')).toBe('sk_live_••••••••')
    expect(secretMasks.api('a1b2c3d4')).toBe('••••••••')
    expect(secretMasks.api('abc-de')).toBe('••••••••')
    expect(secretMasks.api('')).toBeNull()
  })

  it('by path: the exact path first, then the fewest wildcards, else full', () => {
    const option = { 'stores.*.password': 'none', 'stores.paris.password': 'api', 'keys[*]': 'api' } as const
    expect(resolveSecretMask(option, ['stores', 'paris', 'password'])).toBe(secretMasks.api)
    expect(resolveSecretMask(option, ['stores', 'lyon', 'password'])).toBe(secretMasks.none)
    expect(resolveSecretMask(option, ['keys', 3])).toBe(secretMasks.api)
    expect(resolveSecretMask(option, ['other'])).toBe(secretMasks.full)
    expect(resolveSecretMask(undefined, ['x'])).toBe(secretMasks.full)
    expect(resolveSecretMask('api', ['x'])).toBe(secretMasks.api)
  })
})

describe('a secret field', () => {
  it('is a masked input that starts empty, whatever the document holds', () => {
    const { target } = mount()
    const token = field(target, 'api.token')
    expect(token.type).toBe('password')
    expect(token.value).toBe('')
    expect(token.getAttribute('autocomplete')).toBe('new-password')
    // A value is there: fixed dots say so, the help moves to the tooltip and the form's help
    expect(token.placeholder).toBe('••••••••')
    expect(token.title).toBe('set on 2026-11-20; unchanged if empty')
    expect(target.querySelector('[data-path="api.token"] .vye-hint')!.textContent).toContain('set on 2026-11-20; unchanged if empty')
    expect(target.querySelector('[data-path="api.token"] [data-secret]')!.getAttribute('data-secret')).toBe('set')
    // writeOnly too
    const secret = field(target, 'api.client_secret')
    expect(secret.type).toBe('password')
    expect(secret.value).toBe('')
    expect(secret.placeholder).toBe('••••••••')
    expect(secret.title).toBe('The client secret')
    // The value in place is nowhere in the form
    expect(target.querySelector('.vye-tree')!.innerHTML).not.toContain('s3cr3t-old')
    // An ordinary field stays in clear
    expect(field(target, 'api.url').type).toBe('text')
  })

  it('an empty secret shows its help, the default one when the schema gives none', () => {
    const schema: JsonSchema = { type: 'object', properties: { pw: { type: 'string', format: 'password' }, key: { type: 'string', writeOnly: true, 'x-placeholder': 'not set yet' } } }
    const { target } = mount({ schema, content: 'pw:\nkey: ""\n' })
    expect(field(target, 'pw').placeholder).toBe('Unchanged if left empty')
    expect(field(target, 'key').placeholder).toBe('not set yet')
    expect(target.querySelector('[data-path="pw"] [data-secret]')!.getAttribute('data-secret')).toBe('empty')
  })

  it('takes the host mask: an API key shows its prefix, never the rest', () => {
    const secretMask = (value: unknown) => {
      if (typeof value !== 'string' || !value) return null
      const prefix = /^[a-z]+-/.exec(value)?.[0] ?? ''
      return `${prefix}••••••••`
    }
    const { target } = mount({ content: 'api:\n  token: foo-a1b2c3d4\n  client_secret: plain\n', secretMask })
    expect(field(target, 'api.token').placeholder).toBe('foo-••••••••')
    expect(field(target, 'api.client_secret').placeholder).toBe('••••••••')
    expect(target.querySelector('.vye-tree')!.innerHTML).not.toContain('a1b2c3d4')
  })

  it('takes a built-in mask by name, or masks by path', () => {
    const content = 'api:\n  url: u\n  token: foo-a1b2c3d4\n  client_secret: sk_live_9f8e7d6c5b4a\n'
    let { target } = mount({ content, secretMask: 'api' })
    expect(field(target, 'api.token').placeholder).toBe('foo-••••••••')
    expect(field(target, 'api.client_secret').placeholder).toBe('sk_live_••••••••')
    editor!.destroy()
    ;({ target } = mount({ content, secretMask: { 'api.token': 'api', 'api.*': 'none' } }))
    expect(field(target, 'api.token').placeholder).toBe('foo-••••••••')
    // 'none': no mask, the help shows
    expect(field(target, 'api.client_secret').placeholder).toBe('The client secret')
    editor!.destroy()
    ;({ target } = mount({ content, secretMask: { 'other.path': 'api' } }))
    // No path matches: full
    expect(field(target, 'api.token').placeholder).toBe('••••••••')
    expect(target.querySelector('.vye-tree')!.innerHTML).not.toMatch(/a1b2c3d4|9f8e7d6c5b4a/)
  })

  it('a host mask that throws falls back to the dots', () => {
    const { target } = mount({
      secretMask: () => {
        throw new Error('x')
      },
    })
    expect(field(target, 'api.token').placeholder).toBe('••••••••')
  })

  it('left empty, does not change the document', () => {
    const onChange = vi.fn()
    const { target, editor } = mount({ onChange })
    change(field(target, 'api.token'), '')
    expect(onChange).not.toHaveBeenCalled()
    expect(editor.get()).toBe(CONTENT)
  })

  it('typed, sets a new value in place of the marker, and keeps showing it masked', () => {
    const onChange = vi.fn()
    const { target, editor } = mount({ onChange })
    change(field(target, 'api.token'), 'n3w-t0ken')
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(editor.get()).toContain('  token: n3w-t0ken   # set by the server\n')
    const token = field(target, 'api.token')
    expect(token.type).toBe('password')
    expect(token.value).toBe('n3w-t0ken')
    // Shown in clear on demand: what the user typed
    toggle(target, 'api.token')!.click()
    expect(field(target, 'api.token').type).toBe('text')
  })

  it('in the tree too', () => {
    const { target } = mount({ mode: 'tree' })
    const token = field(target, 'api.token')
    expect(token.type).toBe('password')
    expect(token.value).toBe('')
  })

  it('without canReveal, offers no way to see the value in place', () => {
    const { target } = mount()
    expect(toggle(target, 'api.token')!.disabled).toBe(true)
  })

  it('with canReveal, shows the current value in that field only, for a while, outside the document', async () => {
    const revealSecret = vi.fn(async () => 's3cr3t-old')
    const onReveal = vi.fn()
    const onChange = vi.fn()
    const { target, editor } = mount({ canReveal: true, revealSecret, onReveal, onChange, revealTimeout: 50 })
    const button = toggle(target, 'api.client_secret')!
    expect(button.disabled).toBe(false)
    button.click()
    await flush()
    expect(revealSecret).toHaveBeenCalledWith(['api', 'client_secret'])
    expect(onReveal).toHaveBeenCalledWith(['api', 'client_secret'])
    const input = field(target, 'api.client_secret')
    expect(input.value).toBe('s3cr3t-old')
    expect(input.type).toBe('text')
    expect(input.readOnly).toBe(true)
    // One secret at a time: the other stays masked
    expect(field(target, 'api.token').value).toBe('')
    // Not an edit
    input.dispatchEvent(new Event('change'))
    expect(onChange).not.toHaveBeenCalled()
    expect(editor.get()).toBe(CONTENT)
    // Masked again after the timeout
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(input.value).toBe('')
    expect(input.type).toBe('password')
    expect(input.readOnly).toBe(false)
  })

  it('hides a revealed value on the next click', async () => {
    const { target } = mount({ canReveal: true, revealSecret: async () => 'v' })
    toggle(target, 'api.token')!.click()
    await flush()
    expect(field(target, 'api.token').value).toBe('v')
    toggle(target, 'api.token')!.click()
    expect(field(target, 'api.token').value).toBe('')
  })

  it('a refused reveal shows nothing and logs nothing', async () => {
    const onReveal = vi.fn()
    const { target } = mount({
      canReveal: true,
      revealSecret: async () => {
        throw new Error('403')
      },
      onReveal,
    })
    toggle(target, 'api.token')!.click()
    await flush()
    expect(field(target, 'api.token').value).toBe('')
    expect(onReveal).not.toHaveBeenCalled()
  })
})

const BEFORE = `api:
  url: https://a.test
  token: old-token   # rotated
  key: |
    line-one-secret
    line-two-secret
`
const AFTER = `api:
  url: https://b.test
  token: new-token   # rotated
  key: |
    line-one-secret
    line-two-secret
`

describe('secrets in the diff', () => {
  it('is in the main entry too, for a host with its own diff', () => {
    expect(maskFromMain).toBe(maskSecrets)
  })

  it('masks nothing unless asked', () => {
    expect(maskSecrets(BEFORE, AFTER)).toEqual({ original: BEFORE, modified: AFTER })
  })

  it('masks the secretPaths on both sides; a changed one says so', () => {
    const { original, modified } = maskSecrets(BEFORE, AFTER, { secretPaths: ['api.token', ['api', 'key']] })
    for (const text of [original, modified]) {
      expect(text).not.toMatch(/old-token|new-token|line-one-secret|line-two-secret/)
      expect(text).toContain('https://')
      expect(text).toContain('# rotated')
    }
    expect(original).toContain('token: ••••••')
    expect(modified).toContain('token: •••••• (changed)')
    // Unchanged: the same mask on both sides
    expect(original).toMatch(/key: ••••••\n$/)
    expect(modified).toMatch(/key: ••••••\n$/)
  })

  it('masks the schema secrets when a schema is given', () => {
    const schema: JsonSchema = { type: 'object', properties: { api: { type: 'object', properties: { token: { type: 'string', writeOnly: true } } } } }
    const { original, modified } = maskSecrets(BEFORE, AFTER, { schema })
    expect(original + modified).not.toMatch(/old-token|new-token/)
  })

  it('masks a side that does not parse line by line, block values included', () => {
    const broken = `${AFTER}bad: [\n`
    const { modified } = maskSecrets(BEFORE, broken, { secretPaths: ['api.token', 'api.key'] })
    expect(modified).not.toMatch(/new-token|line-one-secret|line-two-secret/)
    expect(modified).toContain('url: https://b.test')
  })

  it('diffYaml still lists the changed secret, the line diff compares the masked texts', () => {
    const result = diffYaml(BEFORE, AFTER, { secretPaths: ['api.token'] })
    expect(result.paths).toEqual([
      ['api', 'url'],
      ['api', 'token'],
    ])
    expect(result.changes).toBeGreaterThan(0)
  })

  it('createYamlDiff never shows a secret', () => {
    const target = document.createElement('div')
    document.body.appendChild(target)
    diff = createYamlDiff({ target, props: { original: BEFORE, modified: AFTER, secretPaths: ['api.token', 'api.key'], collapseUnchanged: false } })
    expect(target.textContent).not.toMatch(/old-token|new-token|line-one-secret/)
    expect(target.textContent).toContain('•••••• (changed)')
    diff.updateProps({ view: 'unified' })
    expect(target.textContent).not.toMatch(/old-token|new-token|line-one-secret/)
  })
})

describe('secrets in the text view', () => {
  const text = (target: HTMLElement) => target.querySelector('.vye-text .cm-content')!

  it('hides the values the host gave behind a lock and their mask', () => {
    const { target, editor } = mount({ mode: 'text', secretMask: { 'api.client_secret': 'api' } })
    editor.setMode('text')
    const masks = [...target.querySelectorAll<HTMLElement>('[data-role="secret-mask"]')]
    // s3cr3t- is not letters only: no prefix shows
    expect(masks.map((m) => m.textContent)).toEqual(['🔒 ••••••••', '🔒 ••••••••'])
    expect(text(target).textContent).not.toContain('«secret»')
    expect(text(target).textContent).not.toContain('s3cr3t-old')
    expect(text(target).textContent).toContain('https://example.test')
    expect(masks[0].title).toMatch(/secret/i)
  })

  it('shows a value typed since, flagged as a secret, and hides it again once the host gives it', () => {
    const { target, editor } = mount({ mode: 'text' })
    editor.setMode('text')
    const cm = target.querySelector<HTMLElement>('.vye-text .cm-editor')!
    // An edit from a view (the tree) counts as typed
    editor.setMode('form')
    change(field(target, 'api.client_secret'), 'brand-new')
    editor.setMode('text')
    expect(cm.querySelector('.vye-secret-value')?.textContent).toBe('brand-new')
    expect(target.querySelectorAll('[data-role="secret-mask"]')).toHaveLength(1)
    // The host gives a new text (saved, reloaded): its values are hidden
    editor.updateProps({ content: CONTENT.replace('s3cr3t-old', 'saved-value') })
    expect(cm.querySelector('.vye-secret-value')).toBeNull()
    expect(target.querySelectorAll('[data-role="secret-mask"]')).toHaveLength(2)
  })
})
