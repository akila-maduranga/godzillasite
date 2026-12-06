// Declarative descriptions of everything the admin panel can edit. One table
// of the database = one entity; the generic CRUD route (routes/crud.js), the
// validators and the admin panel's requests all read these definitions, so
// adding a field means adding one line here.
import { PRODUCT_CATEGORIES, PROJECT_CATEGORIES, SERVICE_ICONS } from '../shared/catalog.js';
import { sanitizePricing } from '../shared/pricing.js';
import { clean, intIn, safeUrl, slugify } from './inputs.js';

// ---- field types: untrusted value -> stored value ----
// A type returns undefined for "not an acceptable value" (the key is then left out).
const text = max => v => (typeof v === 'object' ? undefined : clean(v, max));
const textOrNull = max => v => (v == null || v === '') ? null : text(max)(v);
// a switch: only a real boolean is stored ("false" as text would otherwise mean true)
const bool = () => v => (typeof v === 'boolean' ? v : undefined);
const int = (min, max, dflt) => v => intIn(v, min, max, dflt);
const oneOf = options => v => (options.includes(v) ? v : undefined);
const list = (max, itemMax) => v => (Array.isArray(v) ? v.slice(0, max).map(x => clean(x, itemMax)) : []);
const url = () => v => safeUrl(v);
// a site-internal link such as '/store' (never an external URL)
const localLink = () => v => (typeof v === 'string' && /^\/(?!\/)/.test(v) ? v.slice(0, 500) : null);
const pricing = () => v => sanitizePricing(v);

const ID_PATTERN = /^[a-zA-Z0-9_-]{1,80}$/;

export const ENTITIES = {
  products: {
    table: 'products',
    key: 'id',
    label: 'product',
    order: 'sort.asc,name.asc',
    defaults: { category: 'graphic', tagline: '', note: null, icon: 'Package', active: true, sort: 0 },
    fields: {
      name: text(120),
      tagline: text(300),
      note: textOrNull(500),
      icon: text(40),
      category: oneOf(Object.keys(PRODUCT_CATEGORIES)),
      active: bool(),
      sort: int(0, 9999, 0),
      pricing: pricing(),
    },
    required: ['name'],
    // an explicit id is kept as typed; otherwise the name becomes the id
    keyFrom: b => (b.id != null && String(b.id).trim() ? String(b.id).trim() : slugify(b.name)),
    // a validator returns null when the row is fine, or a message when not
    validate: {
      pricing: row => (Object.keys(row.pricing || {}).length ? null : 'pricing has no valid fields'),
    },
  },
  services: {
    table: 'services',
    key: 'id',
    label: 'service',
    order: 'sort.asc,id.asc',
    defaults: { icon: 'compass', description: '', features: [], link: null, active: true, sort: 0 },
    fields: {
      icon: oneOf(Object.keys(SERVICE_ICONS)),
      title: text(120),
      description: text(600),
      features: list(12, 30),
      link: localLink(),
      active: bool(),
      sort: int(0, 9999, 0),
    },
    keyFrom: b => slugify(b.id || b.title),
    required: ['title'],
  },
  portfolio_projects: {
    table: 'portfolio_projects',
    key: 'id',
    label: 'project',
    order: 'sort.asc,id.asc',
    defaults: { client: '', category: 'graphic', summary: '', description: '', image_url: null, link: null, tags: [], active: true, sort: 0 },
    fields: {
      title: text(120),
      client: text(80),
      category: oneOf(Object.keys(PROJECT_CATEGORIES)),
      summary: text(300),
      description: text(4000),
      image_url: url(),
      link: url(),
      tags: list(12, 30),
      active: bool(),
      sort: int(0, 9999, 0),
    },
    keyFrom: b => slugify(b.id || b.title),
    required: ['title'],
  },
  client_logos: {
    table: 'client_logos',
    key: 'id',
    numericKey: true,
    label: 'logo',
    order: 'sort.asc,id.asc',
    defaults: { image_url: null, link: null, active: true, sort: 0 },
    fields: { name: text(80), image_url: url(), link: url(), active: bool(), sort: int(0, 9999, 0) },
    required: ['name'],
  },
  testimonials: {
    table: 'testimonials',
    key: 'id',
    numericKey: true,
    label: 'testimonial',
    order: 'sort.asc,id.asc',
    defaults: { role: '', rating: 5, active: true, sort: 0 },
    fields: { quote: text(1000), author: text(80), role: text(120), rating: int(1, 5, 5), active: bool(), sort: int(0, 9999, 0) },
    required: ['quote', 'author'],
  },
};

// Read the valid, present fields of an admin payload. Values the type does
// not accept are dropped rather than stored.
export function pickFields(def, input) {
  const out = {};
  for (const [name, coerce] of Object.entries(def.fields)) {
    if (!input || input[name] === undefined) continue;
    const value = coerce(input[name]);
    if (value !== undefined) out[name] = value;
  }
  return out;
}

// Build the row for a new record: defaults first, then the accepted fields.
export function createRow(def, input) {
  input = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  const row = { ...structuredClone(def.defaults), ...pickFields(def, input) };
  for (const name of def.required || []) {
    if (row[name] == null || row[name] === '') return `${name} is required`;
  }
  for (const [name, check] of Object.entries(def.validate || {})) {
    const problem = check(row);
    if (problem) return problem;
  }
  const id = def.numericKey ? null : def.keyFrom(input);
  if (!def.numericKey) {
    if (!ID_PATTERN.test(id)) return 'id must be 1-80 characters (letters, digits, dash or underscore)';
    row[def.key] = id;
  }
  return row;
}
