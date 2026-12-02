import { createYamlEditor, type JsonSchema } from '../src/index'
import '../src/styles.css'

const content = `# Availability filters, by store
filters:
  # Paris: the flagship
  paris:
    enabled: true   # live since March
    min_stock: 3
    channel: web
    warehouse: PAR-1
    tags: [summer, outlet]

  lyon:
    enabled: false
    min_stock: 1
    channel: store
    skus:
    - A1
    - "B2"
    note: 'it''s fine'

# Alerts: each kind has its own keys (in the text, Ctrl+Space offers them)
alerts:
  - type: email
    to: ops@example.test
  - type: webhook
    url: https://hooks.example.test/stock
`

const schema: JsonSchema = {
  type: 'object',
  properties: {
    filters: {
      title: 'Filters',
      type: 'object',
      additionalProperties: {
        type: 'object',
        required: ['enabled'],
        properties: {
          enabled: { type: 'boolean', title: 'Enabled' },
          min_stock: { type: 'integer', title: 'Minimum stock', minimum: 0, maximum: 1000, description: 'Units kept back' },
          channel: { enum: ['web', 'store', 'both'], title: 'Channel' },
          // Values computed by the app as one types (the suggest prop below)
          warehouse: { type: 'string', title: 'Warehouse', 'x-suggest': 'warehouses', description: 'Offered by the app, from the channel' },
          tags: { type: 'array', items: { type: 'string', minLength: 2 }, title: 'Tags' },
          skus: { type: 'array', items: { type: 'string', pattern: '^[A-Z][0-9]+$' }, title: 'SKUs' },
          note: { type: 'string', title: 'Note', format: 'textarea' },
        },
        additionalProperties: false,
      },
    },
    alerts: {
      title: 'Alerts',
      type: 'array',
      items: {
        oneOf: [
          { title: 'Email', type: 'object', required: ['type', 'to'], properties: { type: { const: 'email' }, to: { type: 'string', title: 'To' }, subject: { type: 'string', title: 'Subject' } } },
          {
            title: 'Webhook',
            type: 'object',
            required: ['type', 'url'],
            properties: { type: { const: 'webhook' }, url: { type: 'string', title: 'URL' }, method: { enum: ['POST', 'PUT'], title: 'Method' }, retries: { type: 'integer', title: 'Retries' } },
          },
        ],
        discriminator: { propertyName: 'type' },
      },
    },
  },
}

const out = document.getElementById('out')!
const target = document.getElementById('editor')!
const editor = createYamlEditor({
  target,
  props: {
    content,
    schema,
    // A source of suggestions, as a server would answer it: slow, and depending on another field
    suggest: async (source, { path, prefix, document }) => {
      await new Promise((resolve) => setTimeout(resolve, 300))
      if (source !== 'warehouses') return []
      const store = (document as { filters?: Record<string, { channel?: string }> })?.filters?.[path[1] as string]
      const all = store?.channel === 'store' ? ['LYS-1', 'LYS-2'] : ['PAR-1', 'PAR-2', { value: 'WEB-EU', label: 'WEB-EU (online)' }]
      return all.filter((w) => (typeof w === 'string' ? w : w.value).toLowerCase().startsWith(prefix.toLowerCase()))
    },
    onChange: (text, status) => {
      out.textContent = `${text}\n---\n${JSON.stringify({ syntaxErrors: status.syntaxErrors.length, problems: status.problems }, null, 2)}`
    },
  },
})
;(window as unknown as { editor: typeof editor }).editor = editor
out.textContent = editor.get()

document.getElementById('readonly')!.addEventListener('change', (e) => editor.updateProps({ readOnly: (e.target as HTMLInputElement).checked }))
document.getElementById('dark')!.addEventListener('change', (e) => {
  const on = (e.target as HTMLInputElement).checked
  document.body.classList.toggle('theme-dark', on)
  target.classList.toggle('vye-theme-dark', on)
})
document.getElementById('problem')!.addEventListener('click', () =>
  editor.updateProps({ problems: [{ path: ['filters', 'lyon', 'channel'], message: 'Server: no store channel for Lyon this week' }] })
)
