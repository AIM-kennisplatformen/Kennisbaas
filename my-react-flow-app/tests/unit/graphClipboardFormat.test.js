import { describe, expect, it } from 'vitest';

import {
  CLIPBOARD_KIND,
  CLIPBOARD_LIMITS,
  buildClipboardPayload,
  createLinkTargetResolver,
  extractClipboardPayload,
  serializeClipboardPayload,
  validateClipboardPayload,
} from '../../src/clipboard/graphClipboardFormat';

const SCHEMA = {
  concept_types: [
    {
      type_name: 'musician',
      attributes: [
        { name: 'instrument', value_type: 'string', multi_valued: false },
        { name: 'subsets', value_type: 'string', multi_valued: true },
      ],
    },
    { type_name: 'genre', attributes: [] },
  ],
  arrow_types: [{
    type_name: 'generic_arrow',
    attributes: [
      { name: 'label_forward', value_type: 'string' },
      { name: 'label_backward', value_type: 'string' },
      { name: 'description', value_type: 'string' },
      { name: 'flipped_direction', value_type: 'boolean' },
      { name: 'weight', value_type: 'double' },
    ],
  }],
};

const MILES = {
  concept_uuid: 'miles', type_name: 'musician', label: 'Miles Davis', description: 'Trumpet',
  position_x: 100, position_y: 200, has_wiki: true, is_unplaced: true,
  instrument: 'trumpet', subsets: ['jazz-team'],
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-02-01T00:00:00Z', iid: '0x1', wiki_content: '# old', legacy: 'x',
};
const JAZZ = {
  concept_uuid: 'jazz', type_name: 'genre', label: 'Jazz', description: '',
  position_x: 400, position_y: 260, has_wiki: false,
};

function wikiWithLink(targetId, target) {
  return {
    root: {
      type: 'root', version: 1, direction: null, format: '', indent: 0,
      children: [{
        type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '',
        children: [{
          type: 'wiki-link', version: 1, target, targetId, displayText: null, entityType: null,
          direction: null, format: '', indent: 0,
          children: [{ type: 'text', version: 1, text: target, format: 0, style: '', mode: 'normal', detail: 0 }],
        }],
      }],
    },
  };
}

function buildSample(overrides = {}) {
  return buildClipboardPayload({
    id: 'payload-1',
    source: { kbSlug: 'music', schemaName: 'music' },
    schema: SCHEMA,
    concepts: [
      { record: MILES, position: { x: 100, y: 200 }, size: { width: 160, height: 80 }, wiki: wikiWithLink(null, 'Jazz') },
      { record: JAZZ, position: { x: 400, y: 260 }, size: { width: 120, height: 60 }, wiki: null },
    ],
    relations: [
      {
        arrow_uuid: 'miles-jazz', type_name: 'generic_arrow', source_concept_uuid: 'miles', target_concept_uuid: 'jazz',
        label_forward: 'plays', label_backward: 'played by', flipped_direction: false, description: '', weight: 0.5,
        created_at: '2026-01-01T00:00:00Z',
      },
      {
        arrow_uuid: 'miles-outside', type_name: 'generic_arrow', source_concept_uuid: 'miles', target_concept_uuid: 'outside',
        label_forward: 'knows',
      },
    ],
    resolveLinkTarget: createLinkTargetResolver([MILES, JAZZ]),
    ...overrides,
  });
}

describe('buildClipboardPayload', () => {
  it('copies only schema-declared user fields and drops server and internal fields', () => {
    const payload = buildSample();
    expect(payload.kind).toBe(CLIPBOARD_KIND);
    expect(payload.version).toBe(1);
    expect(payload.concepts[0]).toEqual({
      id: 'miles',
      type_name: 'musician',
      label: 'Miles Davis',
      description: 'Trumpet',
      x: 0,
      y: 0,
      has_wiki: true,
      attributes: { instrument: 'trumpet', subsets: ['jazz-team'] },
      wiki: expect.any(Object),
    });
    expect(payload.concepts[1]).toEqual(expect.objectContaining({ id: 'jazz', x: 300, y: 60, attributes: {}, wiki: null }));
  });

  it('stores positions relative to the fragment and the fragment size from measured nodes', () => {
    expect(buildSample().size).toEqual({ width: 420, height: 120 });
  });

  it('keeps only relations with both ends in the copied set and their declared fields', () => {
    const { relations } = buildSample();
    expect(relations).toEqual([{
      id: 'miles-jazz',
      source: 'miles',
      target: 'jazz',
      type_name: 'generic_arrow',
      label_forward: 'plays',
      label_backward: 'played by',
      flipped_direction: false,
      description: '',
      attributes: { weight: 0.5 },
    }]);
  });

  it('resolves title-only wiki links to a UUID the way the editor does', () => {
    const link = buildSample().concepts[0].wiki.root.children[0].children[0];
    expect(link.targetId).toBe('jazz');
  });

  it('copies a record without a type as an unidentified concept so the payload stays valid', () => {
    const payload = buildSample({
      concepts: [{ record: { concept_uuid: 'legacy', label: 'Legacy' }, position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, wiki: null }],
      relations: [],
    });
    expect(payload.concepts[0].type_name).toBe('unidentified_flying_concept');
    expect(validateClipboardPayload(structuredClone(payload)).ok).toBe(true);
  });

  it('does not mutate the wiki state it was given', () => {
    const wiki = wikiWithLink(null, 'Jazz');
    buildSample({
      concepts: [{ record: MILES, position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, wiki }],
    });
    expect(wiki.root.children[0].children[0].targetId).toBeNull();
  });
});

describe('createLinkTargetResolver', () => {
  const resolve = createLinkTargetResolver([
    { concept_uuid: 'a', label: 'Jazz' },
    { concept_uuid: 'b', label: 'jazz' },
    { concept_uuid: 'c', label: 'Rock' },
  ]);

  it.each([
    ['an existing target id wins over the title', 'c', 'Jazz', 'c'],
    ['a missing target id falls back to the first case-insensitive title match', 'gone', 'JAZZ', 'a'],
    ['no id and no title match resolves to null', null, 'Blues', null],
    ['an empty title resolves to null', null, '', null],
  ])('%s', (_name, targetId, target, expected) => {
    expect(resolve(targetId, target)).toBe(expected);
  });
});

describe('serialize and extract', () => {
  it('round-trips the payload through the text/html carrier and lists titles as text', () => {
    const payload = buildSample();
    const { html, text } = serializeClipboardPayload(payload);
    expect(text).toBe('Miles Davis\nJazz');
    expect(html).toContain('<p>Miles Davis</p><p>Jazz</p>');
    expect(extractClipboardPayload(html)).toEqual({ status: 'ok', payload });
  });

  it('escapes titles in the visible HTML', () => {
    const payload = buildSample({
      concepts: [{ record: { ...JAZZ, label: '<b>Rock & "Roll"</b>' }, position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, wiki: null }],
      relations: [],
    });
    expect(serializeClipboardPayload(payload).html).toContain('<p>&lt;b&gt;Rock &amp; &quot;Roll&quot;&lt;/b&gt;</p>');
  });

  it('round-trips non-ASCII text', () => {
    const payload = buildSample({
      concepts: [{ record: { ...JAZZ, label: 'Café ☕ 日本' }, position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, wiki: null }],
      relations: [],
    });
    expect(extractClipboardPayload(serializeClipboardPayload(payload).html).payload.concepts[0].label).toBe('Café ☕ 日本');
  });

  it('survives a browser re-serialising the HTML with single-quoted attributes and a wrapper', () => {
    const { html } = serializeClipboardPayload(buildSample());
    const rewrapped = `<html><body><!--StartFragment-->${html.replace(/"/g, "'")}<!--EndFragment--></body></html>`;
    expect(extractClipboardPayload(rewrapped).status).toBe('ok');
  });

  it.each([
    ['plain HTML without the marker', '<p>Hello</p>', 'none'],
    ['empty input', '', 'none'],
    ['a marker with an unknown prefix', '<div data-kennisbaas-clipboard="v9.abc"></div>', 'invalid'],
    ['a marker with characters outside base64url', '<div data-kennisbaas-clipboard="v1.ab+c/"></div>', 'invalid'],
    ['a marker that is not JSON', `<div data-kennisbaas-clipboard="v1.${btoa('nope')}"></div>`, 'invalid'],
  ])('reports %s', (_name, html, status) => {
    expect(extractClipboardPayload(html).status).toBe(status);
  });

  it('refuses an oversized marker before decoding it', () => {
    const huge = `<div data-kennisbaas-clipboard="v1.${'A'.repeat(CLIPBOARD_LIMITS.maxEncodedLength + 1)}"></div>`;
    expect(extractClipboardPayload(huge)).toEqual({ status: 'invalid', reason: 'too-large' });
  });
});

describe('validateClipboardPayload', () => {
  const valid = () => structuredClone(buildSample());

  it('accepts a payload built by the app', () => {
    expect(validateClipboardPayload(valid())).toEqual({ ok: true, payload: valid() });
  });

  it('drops unknown fields at every level', () => {
    const raw = valid();
    raw.extra = 1;
    raw.concepts[0].created_at = 'x';
    raw.relations[0].iid = '0x2';
    const { payload } = validateClipboardPayload(raw);
    expect(payload).toEqual(valid());
  });

  it.each([
    ['a wrong kind', (raw) => { raw.kind = 'other'; }, 'not-a-graph-fragment'],
    ['a newer version', (raw) => { raw.version = 2; }, 'unsupported-version'],
    ['no concepts', (raw) => { raw.concepts = []; }, 'invalid-concepts'],
    ['duplicate concept ids', (raw) => { raw.concepts[1].id = raw.concepts[0].id; }, 'invalid-concept'],
    ['a non-finite position', (raw) => { raw.concepts[0].x = Number.NaN; }, 'invalid-concept'],
    ['an over-long id', (raw) => { raw.concepts[0].id = 'x'.repeat(CLIPBOARD_LIMITS.maxIdLength + 1); }, 'invalid-concept'],
    ['an over-long string', (raw) => { raw.concepts[0].label = 'x'.repeat(CLIPBOARD_LIMITS.maxStringLength + 1); }, 'invalid-concept'],
    ['a nested object attribute', (raw) => { raw.concepts[0].attributes.instrument = { evil: true }; }, 'invalid-concept'],
    ['an unknown wiki node type', (raw) => { raw.concepts[0].wiki.root.children[0].type = 'script'; }, 'invalid-wiki'],
    ['a wiki without a root', (raw) => { raw.concepts[0].wiki = { children: [] }; }, 'invalid-wiki'],
    ['an invalid size', (raw) => { raw.size = { width: -1, height: 2 }; }, 'invalid-size'],
  ])('rejects %s', (_name, mutate, reason) => {
    const raw = valid();
    mutate(raw);
    expect(validateClipboardPayload(raw)).toEqual({ ok: false, reason });
  });

  it('rejects a wiki deeper than the depth cap', () => {
    const raw = valid();
    let node = { type: 'paragraph', children: [] };
    raw.concepts[0].wiki = { root: { type: 'root', children: [node] } };
    for (let depth = 0; depth < CLIPBOARD_LIMITS.maxWikiDepth + 1; depth += 1) {
      const child = { type: 'quote', children: [] };
      node.children.push(child);
      node = child;
    }
    expect(validateClipboardPayload(raw)).toEqual({ ok: false, reason: 'invalid-wiki' });
  });

  it('rejects more records than a knowledgebase can hold', () => {
    const raw = valid();
    raw.concepts = Array.from({ length: CLIPBOARD_LIMITS.maxRecords + 1 }, (_, index) => ({
      ...raw.concepts[1], id: `c${index}`,
    }));
    raw.relations = [];
    expect(validateClipboardPayload(raw)).toEqual({ ok: false, reason: 'too-many-records' });
  });

  it.each([
    ['a dangling end', (raw) => { raw.relations[0].target = 'nowhere'; }],
    ['a self-loop', (raw) => { raw.relations[0].target = raw.relations[0].source; }],
  ])('drops relations with %s', (_name, mutate) => {
    const raw = valid();
    mutate(raw);
    expect(validateClipboardPayload(raw).payload.relations).toEqual([]);
  });

  it('keeps only the first relation of an unordered concept pair', () => {
    const raw = valid();
    raw.relations.push({ ...raw.relations[0], id: 'reverse', source: 'jazz', target: 'miles' });
    expect(validateClipboardPayload(raw).payload.relations.map(({ id }) => id)).toEqual(['miles-jazz']);
  });

  it('rejects duplicate relation ids', () => {
    const raw = valid();
    raw.concepts.push({ ...raw.concepts[1], id: 'third' });
    raw.relations.push({ ...raw.relations[0], target: 'third' });
    expect(validateClipboardPayload(raw)).toEqual({ ok: false, reason: 'invalid-relation' });
  });

  it('skips prototype keys in attributes instead of changing the object prototype', () => {
    const raw = JSON.parse(JSON.stringify(valid()).replace('"attributes":{"instrument"', '"attributes":{"__proto__":{"polluted":true},"constructor":1,"instrument"'));
    const { payload } = validateClipboardPayload(raw);
    const { attributes } = payload.concepts[0];
    expect(Object.getPrototypeOf(attributes)).toBe(Object.prototype);
    expect(attributes.polluted).toBeUndefined();
    expect(Object.keys(attributes)).toEqual(['instrument', 'subsets']);
  });

  it.each([
    ['a far-away position', (raw) => { raw.concepts[0].x = 2 * CLIPBOARD_LIMITS.maxCoordinate; }, 'invalid-concept'],
    ['an enormous fragment size', (raw) => { raw.size.width = 5 * CLIPBOARD_LIMITS.maxCoordinate; }, 'invalid-size'],
  ])('rejects %s', (_name, mutate, reason) => {
    const raw = valid();
    mutate(raw);
    expect(validateClipboardPayload(raw)).toEqual({ ok: false, reason });
  });

  it.each([null, 'text', 42, []])('rejects a non-object payload (%j)', (raw) => {
    expect(validateClipboardPayload(raw).ok).toBe(false);
  });
});

describe('wiki sanitising', () => {
  function withWiki(children) {
    const raw = structuredClone(buildSample());
    raw.concepts[0].wiki = { root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children } };
    return raw;
  }

  function paragraph(...children) {
    return { type: 'paragraph', version: 1, direction: null, format: '', indent: 0, textFormat: 0, textStyle: '', children };
  }

  function text(value, extra = {}) {
    return { type: 'text', version: 1, text: value, format: 0, style: '', mode: 'normal', detail: 0, ...extra };
  }

  function sanitized(children) {
    const result = validateClipboardPayload(withWiki(children));
    return result.ok ? result.payload.concepts[0].wiki.root.children : result.reason;
  }

  it.each([
    ['a heading tag that is not h1 to h6', [{ type: 'heading', tag: 'h1 onclick=x', version: 1, children: [] }]],
    ['a text node directly under the root', [text('loose')]],
    ['a list item outside a list', [{ type: 'listitem', version: 1, value: 1, children: [] }]],
    ['an unknown list type', [{ type: 'list', listType: 'spiral', start: 1, version: 1, children: [] }]],
    ['children under a text node', [paragraph({ ...text('x'), children: [] })]],
    ['a non-numeric text format', [paragraph(text('x', { format: 'bold' }))]],
    ['an out-of-range indent', [{ ...paragraph(), indent: 9999 }]],
    ['an unknown text mode', [paragraph(text('x', { mode: 'evil' }))]],
    ['a block inside a paragraph', [paragraph(paragraph())]],
  ])('rejects %s', (_name, children) => {
    expect(sanitized(children)).toBe('invalid-wiki');
  });

  it('accepts a single text node longer than the per-field cap, bounded by the wiki cap', () => {
    const long = 'x'.repeat(CLIPBOARD_LIMITS.maxStringLength + 1);
    expect(sanitized([paragraph(text(long))])[0].children[0].text).toHaveLength(long.length);
  });

  it('drops inline styles, node state and unknown keys', () => {
    const [result] = sanitized([{
      ...paragraph(text('x', { style: 'background:url(https://evil.example)', $: { evil: 1 }, onclick: 'x' })),
      textStyle: 'color:red',
      $: { state: true },
    }]);
    expect(result.textStyle).toBe('');
    expect(result).not.toHaveProperty('$');
    expect(result.children[0]).toEqual(text('x'));
  });

  it('turns a non-string wiki-link entity type into null', () => {
    const [result] = sanitized([paragraph({
      type: 'wiki-link', version: 1, target: 'Jazz', targetId: null, displayText: null, entityType: { evil: true },
      direction: null, format: '', indent: 0, children: [text('Jazz')],
    })]);
    expect(result.children[0].entityType).toBeNull();
  });

  function externalLink(url, children) {
    return { type: 'link', url, rel: null, target: null, title: null, version: 1, direction: null, format: '', indent: 0, children };
  }

  it.each([
    ['javascript:', 'javascript:alert(document.cookie)'],
    ['javascript: in capitals behind a space', ' JavaScript:alert(1)'],
    ['data:', 'data:text/html,<script>alert(1)</script>'],
    ['vbscript:', 'vbscript:msgbox(1)'],
    ['file:', 'file:///etc/passwd'],
    ['a relative path', '/admin'],
  ])('keeps the text of a link to %s but not the link', (_name, url) => {
    const [result] = sanitized([paragraph(text('see '), externalLink(url, [text('this', { format: 1 })]), text(' now'))]);
    expect(result.children).toEqual([text('see '), text('this', { format: 1 }), text(' now')]);
  });

  it.each([
    ['https:', 'https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['mailto:', 'mailto:miles@example.com', 'mailto:miles@example.com'],
    ['tel:', 'tel:+31201234567', 'tel:+31201234567'],
    ['a bare domain, as the link dialog stores it', 'example.com/page', 'https://example.com/page'],
  ])('keeps a link to %s the way the editor stores it', (_name, url, stored) => {
    const [result] = sanitized([paragraph(externalLink(url, [text('site')]))]);
    expect(result.children[0]).toEqual(expect.objectContaining({ type: 'link', url: stored, children: [text('site')] }));
  });

  it('keeps every field the editor writes for headings, lists, quotes, code and links', () => {
    const children = [
      { type: 'heading', tag: 'h2', version: 1, direction: 'ltr', format: 'center', indent: 0, children: [text('Title')] },
      {
        type: 'list', listType: 'number', start: 3, tag: 'ol', version: 1, direction: null, format: '', indent: 0,
        children: [{ type: 'listitem', value: 3, version: 1, direction: null, format: '', indent: 1, children: [text('One')] }],
      },
      { type: 'quote', version: 1, direction: null, format: '', indent: 0, children: [text('Q'), { type: 'linebreak', version: 1 }] },
      { type: 'code', language: 'js', version: 1, direction: null, format: '', indent: 0, children: [text('x()')] },
      paragraph({
        type: 'link', url: 'https://example.com', rel: 'noreferrer', target: null, title: null,
        version: 1, direction: null, format: '', indent: 0, children: [text('site', { format: 1 })],
      }),
    ];
    expect(sanitized(structuredClone(children))).toEqual(children);
  });
});
