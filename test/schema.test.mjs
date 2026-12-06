// Input hygiene and the entity definitions that drive the generic CRUD route.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ENTITIES, createRow, pickFields } from '../server/schema.js';
import { clean, eqNum, eqStr, intIn, safeUrl, slugify } from '../server/inputs.js';
import { esc } from '../shared/text.js';
import { sanitizeConfig, withDefaults } from '../server/config.js';

test('clean(): text only — control characters removed, length clamped', () => {
  assert.equal(clean('a\u0000b\u001Fc'), 'abc');
  assert.equal(clean('abcdef', 3), 'abc');
  assert.equal(clean(null), '');
  assert.equal(clean(12.5), '12.5');
});

test('intIn(): a whole number inside the range, else the default', () => {
  assert.equal(intIn('7', 1, 5), 5);
  assert.equal(intIn(2.6, 1, 5), 3);
  assert.equal(intIn('', 1, 5, 9), 9);
  assert.equal(intIn('abc', 1, 5, 9), 9);
  assert.equal(intIn(null, 1, 5), 0);
});

test('safeUrl(): only http(s) and site-relative addresses pass', () => {
  assert.equal(safeUrl('https://example.com/a'), 'https://example.com/a');
  assert.equal(safeUrl('/store'), '/store');
  for (const bad of ['javascript:alert(1)', 'data:text/html,x', '//evil.com', 'vbscript:x', '', null, 'example.com']) assert.equal(safeUrl(bad), null, String(bad));
});

test('esc(): HTML metacharacters are escaped, safe for attributes', () => {
  assert.equal(esc(`<a href="x" title='y'>&</a>`), '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  assert.equal(esc(null), '');
});

test('filters: ids cannot smuggle PostgREST operators', () => {
  assert.equal(eqNum(12), 'id=eq.12');
  assert.equal(eqNum('12'), 'id=eq.12');
  for (const bad of ['1&x=2', 'abc', 0, -1, 1.5, null, '']) assert.equal(eqNum(bad), null, String(bad));
  assert.equal(eqStr('my-card'), 'id=eq.my-card');
  assert.equal(eqStr('a&b'), null);
  assert.equal(eqStr('a/b'), null);
  assert.equal(slugify("Tom's New Service!"), 'toms-new-service');
  assert.equal(slugify('  A---B  '), 'a-b');
  assert.equal(slugify('Harbor Café'), 'harbor-cafe');
});

test('config: unknown keys are dropped, values are coerced, the home page can never be hidden', () => {
  const s = sanitizeConfig({
    contactEmail: ' a@b.co ', whatsapp: 'javascript:alert(1)', packageMinQty: 1, usdRate: 'abc', storeOpen: false,
    evil: 'x', pagesVisible: { index: false, portfolio: true, contact: false, nonsense: true },
  });
  assert.deepEqual(s, {
    contactEmail: 'a@b.co', whatsapp: withDefaults(null).whatsapp, packageMinQty: 2, usdRate: withDefaults(null).usdRate,
    storeOpen: false, pagesVisible: { index: true, portfolio: true, contact: false },
  });
});

test('config: defaults fill everything the templates expect', () => {
  const c = withDefaults(null);
  for (const k of ['contactEmail', 'contactPhone', 'whatsapp', 'currencySymbol', 'usdRate', 'pagesVisible']) assert.notEqual(c[k], undefined, k);
  // portfolio is switched off by default; a stored value switches it on
  assert.equal(c.pagesVisible.portfolio, false);
  assert.equal(withDefaults({ pagesVisible: { portfolio: true } }).pagesVisible.portfolio, true);
  // a partial stored config keeps the default for the rest
  assert.equal(withDefaults({ contactEmail: 'x@y.z' }).contactPhone, c.contactPhone);
});

const valid = {
  products: { name: 'New Cards', pricing: { kind: 'unit', standard: 500, unit: 'card', maxQty: 20 }, category: 'graphic' },
  services: { title: 'Strategy', icon: 'compass' },
  portfolio_projects: { title: 'Sunrise Tea', category: 'branding' },
  client_logos: { name: 'Sunrise Tea' },
  testimonials: { quote: 'Great work.', author: 'Ada' },
};

test('createRow(): every entity builds a complete row with defaults and an id', () => {
  for (const [name, input] of Object.entries(valid)) {
    const def = ENTITIES[name];
    const row = createRow(def, { ...input, evil: '<script>' });
    assert.equal(typeof row, 'object', name);
    for (const key of Object.keys(def.defaults)) assert.notEqual(row[key], undefined, `${name}.${key}`);
    assert.equal('evil' in row, false);
    if (def.numericKey) assert.equal(row[def.key], undefined); // the database numbers it
    else assert.equal(row[def.key], slugify(input.name || input.title));
  }
  const product = createRow(ENTITIES.products, valid.products);
  assert.equal(product.active, true);
  assert.equal(product.icon, 'Package');
  assert.equal(product.pricing.standard, 500);
});

test('createRow(): a product needs a name and a usable price', () => {
  assert.equal(createRow(ENTITIES.products, { pricing: { kind: 'flat', standard: 5 } }), 'name is required');
  assert.equal(createRow(ENTITIES.products, { name: 'No Price' }), 'pricing has no valid fields');
  assert.equal(createRow(ENTITIES.products, { name: 'No Price', pricing: { kind: 'weird', standard: 'x' } }), 'pricing has no valid fields');
  assert.equal(typeof createRow(ENTITIES.products, { name: 'Free', pricing: { kind: 'flat', standard: 0 } }), 'object');
  assert.equal(createRow(ENTITIES.products, null), 'name is required');
  assert.equal(createRow(ENTITIES.testimonials, { quote: 'x' }), 'author is required');
  assert.equal(createRow(ENTITIES.services, { title: 'Ok' }).icon, 'compass');
});

test('createRow(): an id that cannot be used in a URL is refused', () => {
  assert.match(createRow(ENTITIES.products, { id: 'bad/id', name: 'X', pricing: { kind: 'flat', standard: 5 } }), /id must be/);
  // an explicit id is kept exactly as typed, so it must already be usable in a URL
  assert.match(createRow(ENTITIES.products, { id: 'My Card', name: 'X', pricing: { kind: 'flat', standard: 5 } }), /id must be/);
  assert.equal(createRow(ENTITIES.products, { id: 'My_Card', name: 'X', pricing: { kind: 'flat', standard: 5 } }).id, 'My_Card');
});

test('pickFields(): only known fields with acceptable values are stored', () => {
  const fields = pickFields(ENTITIES.portfolio_projects, {
    title: ' A <b>title</b> ', category: 'nope', tags: 'not a list', image_url: 'javascript:alert(1)', link: 'https://example.com/case',
    sort: '12', description: 'x'.repeat(5000), id: 'ignored-because-not-a-field',
  });
  assert.deepEqual(Object.keys(fields).sort(), ['description', 'image_url', 'link', 'sort', 'tags', 'title']);
  assert.equal(fields.category, undefined);
  assert.equal(fields.image_url, null);
  assert.equal(fields.link, 'https://example.com/case');
  assert.equal(fields.description.length, 4000);
  assert.equal(fields.sort, 12);
  assert.equal(fields.tags.length, 0);
  // an explicit false is kept: it is how the admin switches a row off
  assert.equal(pickFields(ENTITIES.portfolio_projects, { active: false }).active, false);
  // anything that is not a real boolean is dropped rather than guessed
  assert.equal(pickFields(ENTITIES.portfolio_projects, { active: 'false' }).active, undefined);
});
