import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkArtTypes, checkEventForm, checkLabelForm, checkLabelPage, checkSeriesForm, editIdsFor } from '../src/checks.js';
import { expectedPhrase, labelSeedProblems, linkType, normalizeUrl, parseSeed, seriesSeedProblems } from '../src/seed.js';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const seed = (rels, urls = []) =>
  parseSeed(
    new URL(
      `https://test.musicbrainz.org/event/create?${new URLSearchParams([
        ['edit-event.name', 'Fiesta'],
        ['edit-event.edit_note', 'src'],
        ...rels.flatMap((t, i) => [[`rels.${i}.type`, 'x'], [`rels.${i}.target`, t]]),
        ...urls.map((u, i) => [`edit-event.url.${i}.text`, u]),
      ])}`,
    ),
    'edit-event',
  );
const item = (href) => ({ hrefs: href ? [href] : [], removed: false, text: '' });
const form = (relationships, extra = {}) => ({
  hasForm: true,
  fields: { 'edit-event.name': { type: 'text', value: 'Fiesta' }, 'edit-event.edit_note': { type: 'textarea', value: 'src' } },
  relationships,
  links: [],
  errors: [],
  editNote: 'src',
  submits: [{ disabled: false }],
  ...extra,
});

describe('checkEventForm relationships', () => {
  it('accepts exactly the seeded entities, in any order', () => {
    assert.deepEqual(checkEventForm(form([item(`/artist/${B}`), item(`/artist/${A}`)]), seed([A, B])), []);
  });

  it('flags a relationship that shows text instead of an entity (no link)', () => {
    const problems = checkEventForm(form([item(`/artist/${A}`), item(null)]), seed([A, B]));
    assert.ok(problems.some((p) => /1 relationship\(s\) in the form do not point to an entity/.test(p)));
    assert.ok(problems.some((p) => p.includes(`relationship to ${B} is not in the form`)));
  });

  it('flags an entity the seed did not ask for, even if the count matches', () => {
    const problems = checkEventForm(form([item(`/artist/${A}`), item(`/artist/${B}`)]), seed([A, A]));
    assert.deepEqual(problems, [`the relationship to ${A} is not in the form`, `the form has an unexpected relationship to ${B}`]);
  });

  it('does not count a relationship marked for removal', () => {
    const removed = { hrefs: [`/artist/${B}`], removed: true, text: '' };
    assert.deepEqual(checkEventForm(form([item(`/artist/${A}`), removed]), seed([A])), []);
  });
});

// Relaciones con dirección y atributos: lo que el editor muestra de cada una es su título de
// fila (la dirección) y lo que sigue a la entidad (\"(time: 19:00)\").
const PARENT = '55555555-5555-4555-8555-555555555555';
const SERIES = '66666666-6666-4666-8666-666666666666';
const TIME = 'ebd303c3-7f57-452a-aa3b-d780ebad868d';
const NUMBER = 'a59c5830-5ec7-38fe-9a21-c7ea54f6650a';
const seedRels = (rels) =>
  parseSeed(
    new URL(
      `https://test.musicbrainz.org/event/create?${new URLSearchParams([
        ['edit-event.name', 'Fiesta'],
        ['edit-event.edit_note', 'src'],
        ...rels.flatMap(([type, target, extra = []], i) => [[`rels.${i}.type`, type], [`rels.${i}.target`, target], ...extra.map(([k, v]) => [`rels.${i}.${k}`, v])]),
      ])}`,
    ),
    'edit-event',
  );
const shown = (kind, mbid, phrase, extra = '') => ({ hrefs: [`/${kind}/${mbid}`], removed: false, text: '', phrase, extra });

describe('checkEventForm direction and attributes', () => {
  const rels = [
    ['818', PARENT, [['backward', '1']]],
    ['798', A, [['attributes.0.type', TIME], ['attributes.0.text_value', '12:40 - 13:00']]],
    ['802', SERIES, [['attributes.0.type', '788'], ['attributes.0.text_value', '5']]],
  ];
  const good = () => [
    shown('event', PARENT, 'part of:'),
    shown('artist', A, 'main performers:', ' (time: 12:40 - 13:00)'),
    shown('series', SERIES, 'part of:', ' (number: 5)'),
  ];

  it('accepts the form that shows each relationship in the requested direction with its attributes, by gid or by numeric id', () => {
    assert.deepEqual(checkEventForm(form(good()), seedRels(rels)), []);
  });

  it('flags a parent shown as \"parts\": MusicBrainz ignored backward and the edit would hang the event the wrong way round', () => {
    const items = good();
    items[0].phrase = 'parts:';
    assert.deepEqual(checkEventForm(form(items), seedRels(rels)), [`the relationship to ${PARENT} is shown as \"parts\", expected \"part of\"`]);
  });

  it('expects \"parts\" when the seed does not ask for backward', () => {
    const s = seedRels([['818', PARENT]]);
    assert.deepEqual(checkEventForm(form([shown('event', PARENT, 'parts:')]), s), []);
    assert.match(checkEventForm(form([shown('event', PARENT, 'part of:')]), s).join(), /shown as \"part of\", expected \"parts\"/);
  });

  it('flags a missing attribute, a different one, and a time that only starts like the requested one', () => {
    const missing = good();
    missing[1].extra = '';
    assert.deepEqual(checkEventForm(form(missing), seedRels(rels)), [`the relationship to ${A} does not show \"time: 12:40 - 13:00\"`]);

    const other = good();
    other[2].extra = ' (number: 50)';
    assert.deepEqual(checkEventForm(form(other), seedRels(rels)), [`the relationship to ${SERIES} does not show \"number: 5\"`]);

    const range = good();
    range[1].extra = ' (time: 12:40 - 13:00)';
    const start = seedRels([['798', A, [['attributes.0.type', TIME], ['attributes.0.text_value', '12:40']]]]);
    assert.match(checkEventForm(form([range[1]]), start).join(), /does not show \"time: 12:40\"/);
  });

  it('does not require attributes the seed did not ask for, and finds the attribute among several', () => {
    assert.deepEqual(checkEventForm(form([shown('artist', A, 'main performers:', ' (time: 20:00)')]), seedRels([['798', A]])), []);
    const s = seedRels([['798', A, [['attributes.0.type', TIME], ['attributes.0.text_value', '20:00']]]]);
    assert.deepEqual(checkEventForm(form([shown('artist', A, 'main performers:', ' (cancelled, time: 20:00)')]), s), []);
  });

  it('pairs two relationships to the same entity by what they show, not by order', () => {
    const s = seedRels([['798', A, [['attributes.0.type', TIME], ['attributes.0.text_value', '20:00']]], ['798', A, [['attributes.0.type', TIME], ['attributes.0.text_value', '22:00']]]]);
    const items = [shown('artist', A, 'main performers:', ' (time: 22:00)'), shown('artist', A, 'main performers:', ' (time: 20:00)')];
    assert.deepEqual(checkEventForm(form(items), s), []);
  });
});

describe('checkEventForm other guards', () => {
  it('refuses a disabled or duplicated Enter edit button, and any form error', () => {
    assert.match(checkEventForm(form([], { submits: [{ disabled: true }] }), seed([])).join(), /disabled/);
    assert.match(checkEventForm(form([], { submits: [{}, {}] }), seed([])).join(), /found 2/);
    assert.match(checkEventForm(form([], { errors: ['Required field.'] }), seed([])).join(), /form error: Required field/);
  });

  it('compares checkbox and multi-line fields by value, ignoring CRLF', () => {
    const s = parseSeed(new URL('https://t/event/create?edit-event.setlist=a%0Ab&edit-event.cancelled=1'), 'edit-event');
    const f = form([], {
      fields: {
        'edit-event.name': { type: 'text', value: 'Fiesta' },
        'edit-event.setlist': { type: 'textarea', value: 'a\r\nb' },
        'edit-event.cancelled': { type: 'checkbox', checked: false },
      },
    });
    assert.deepEqual(checkEventForm(f, s), ['field "edit-event.cancelled" is unchecked, expected checked']);
  });
});

describe('seed parsing', () => {
  it('rejects a repeated parameter (MusicBrainz refuses it) and a link with no URL', () => {
    const s = parseSeed(new URL('https://t/event/create?edit-event.name=a&edit-event.name=b&edit-event.url.0.link_type_id=1'), 'edit-event');
    assert.ok(s.problems.some((p) => /"edit-event.name" is repeated/.test(p)));
  });

  it('keeps seeded relationships in index order, not URL order', () => {
    const s = parseSeed(new URL(`https://t/event/create?rels.1.target=${B}&rels.1.type=x&rels.0.target=${A}&rels.0.type=x`), 'edit-event');
    assert.deepEqual(s.rels.map((r) => r.target), [A, B]);
  });

  it('reads backward (empty and \"0\" are false, as MusicBrainz reads them) and attributes in index order', () => {
    const s = parseSeed(
      new URL(`https://t/event/create?rels.0.type=818&rels.0.target=${A}&rels.0.backward=1&rels.1.type=818&rels.1.target=${B}&rels.1.backward=0&rels.2.type=798&rels.2.target=${B}&rels.2.attributes.1.type=${TIME}&rels.2.attributes.1.text_value=20:00&rels.2.attributes.0.type=788&rels.2.attributes.0.text_value=3`),
      'edit-event',
    );
    assert.deepEqual(s.rels.map((r) => r.backward), [true, false, false]);
    assert.deepEqual(s.rels[2].attributes, [{ type: '788', text_value: '3' }, { type: TIME, text_value: '20:00' }]);
    assert.deepEqual(s.problems, []);
  });

  it('refuses attributes the bot cannot verify, valueless ones, and backward on a type it does not know', () => {
    const s = parseSeed(
      new URL(`https://t/event/create?rels.0.type=x&rels.0.target=${A}&rels.0.backward=1&rels.1.type=798&rels.1.target=${A}&rels.1.attributes.0.type=1&rels.1.attributes.0.text_value=a&rels.1.attributes.1.type=${TIME}`),
      'edit-event',
    );
    assert.equal(s.problems.length, 3);
    assert.match(s.problems.join('\n'), /relationship 0 is seeded backward/);
    assert.match(s.problems.join('\n'), /relationship 1 attribute 0 is not a type the bot can verify/);
    assert.match(s.problems.join('\n'), /relationship 1 attribute 1 \(time\) has no value/);
  });

  it('normalizes URLs the way MusicBrainz cleans them', () => {
    assert.equal(normalizeUrl('http://www.Example.com/a/b/#x'), normalizeUrl('https://example.com/a/b'));
    assert.notEqual(normalizeUrl('https://example.com/a?id=1'), normalizeUrl('https://example.com/a?id=2'));
  });
});

describe('edit IDs', () => {
  it('keeps only the bot account (case-insensitive), as numbers in ascending order', () => {
    const edits = [
      { id: '100', editor: 'MusicManiacs_bot' },
      { id: '9', editor: 'musicmaniacs_BOT' },
      { id: '50', editor: 'someone' },
      { id: '60', editor: null },
    ];
    assert.deepEqual(editIdsFor(edits, 'MusicManiacs_bot'), ['9', '100']);
  });
});

describe('event art types', () => {
  it('requires Poster selected and nothing else', () => {
    const t = (types, errors = []) => checkArtTypes({ types, errors });
    assert.deepEqual(t([{ label: 'Poster', checked: true }, { label: 'Other', checked: false }]), []);
    assert.match(t([{ label: 'Poster', checked: false }]).join(), /not selected/);
    assert.match(t([{ label: 'Poster', checked: true }, { label: 'Other', checked: true }]).join(), /other art types/);
    assert.match(t([{ label: 'Other', checked: true }]).join(), /not offered/);
    assert.match(t([], ['⚠ Unrecognized file']).join(), /Unrecognized file/);
  });
});

describe('series form', () => {
  const seriesSeed = (params) => parseSeed(new URL(`https://test.musicbrainz.org/series/create?${new URLSearchParams(params)}`), 'edit-series');
  const base = [['edit-series.name', 'Balance'], ['edit-series.type_id', '8'], ['edit-series.ordering_type_id', '1'], ['edit-series.edit_note', 'src']];
  const seriesForm = (fields = {}) => ({
    hasForm: true,
    fields: {
      'edit-series.name': { type: 'text', value: 'Balance' },
      'edit-series.type_id': { type: 'select-one', value: '8' },
      'edit-series.ordering_type_id': { type: 'select-one', value: '1' },
      'edit-series.edit_note': { type: 'textarea', value: 'src' },
      ...fields,
    },
    relationships: [],
    links: [],
    errors: [],
    editNote: 'src',
    submits: [{ disabled: false }],
    duplicates: [],
  });

  it('accepts a seed with name, an event series type and an ordering, and nothing else to verify', () => {
    const seed = seriesSeed(base);
    assert.deepEqual(seriesSeedProblems(seed), []);
    assert.deepEqual(checkSeriesForm(seriesForm(), seed), []);
  });

  it('refuses a seed without name, with a type that is not an event series (a release series is 2), a made-up ordering, or relationships', () => {
    const problems = (params) => seriesSeedProblems(seriesSeed(params));
    assert.deepEqual(problems([['edit-series.type_id', '8'], ['edit-series.ordering_type_id', '1']]), ['the series name is not seeded']);
    assert.match(problems([...base.filter(([k]) => k !== 'edit-series.type_id'), ['edit-series.type_id', '2']]).join(), /type_id/);
    assert.match(problems([...base.filter(([k]) => k !== 'edit-series.ordering_type_id'), ['edit-series.ordering_type_id', '3']]).join(), /ordering_type_id/);
    assert.match(problems([...base, ['rels.0.type', '802'], ['rels.0.target', A]]).join(), /without relationships/);
    assert.match(problems(base.filter(([k]) => k !== 'edit-series.type_id')).join(), /type_id/);
  });

  it('flags a type or an ordering the form does not have selected, and names the series, not the event', () => {
    const seed = seriesSeed(base);
    const problems = checkSeriesForm(seriesForm({ 'edit-series.type_id': { type: 'select-one', value: '7' }, 'edit-series.name': { type: 'text', value: '' } }), seed);
    assert.ok(problems.includes('field \"edit-series.type_id\" is \"7\", expected \"8\"'));
    assert.ok(problems.includes('the series name is empty'));
    assert.deepEqual(checkSeriesForm({ hasForm: false }, seed), ['the series form was not found on the page']);
  });
});

describe('label form', () => {
  const labelSeed = (params) => parseSeed(new URL(`https://test.musicbrainz.org/label/create?${new URLSearchParams(params)}`), 'edit-label');
  const base = [['edit-label.name', 'Arcana'], ['edit-label.comment', 'Argentine concert promoter'], ['edit-label.edit_note', 'src']];
  const labelForm = (fields = {}) => ({
    hasForm: true,
    fields: {
      'edit-label.name': { type: 'text', value: 'Arcana' },
      'edit-label.comment': { type: 'text', value: 'Argentine concert promoter' },
      'edit-label.edit_note': { type: 'textarea', value: 'src' },
      ...fields,
    },
    relationships: [],
    links: [],
    errors: [],
    editNote: 'src',
    submits: [{ disabled: false }],
    duplicates: [],
  });

  it('accepts a seed with a name and a comment, and nothing else to verify', () => {
    const seed = labelSeed(base);
    assert.deepEqual(labelSeedProblems(seed), []);
    assert.deepEqual(checkLabelForm(labelForm(), seed), []);
  });

  it('refuses a seed without name, without comment (a namesake could not be told apart) or with relationships', () => {
    const problems = (params) => labelSeedProblems(labelSeed(params));
    assert.deepEqual(problems(base.filter(([k]) => k !== 'edit-label.name')), ['the label name is not seeded']);
    assert.match(problems(base.filter(([k]) => k !== 'edit-label.comment')).join(), /comment is not seeded/);
    assert.match(problems([...base.filter(([k]) => k !== 'edit-label.comment'), ['edit-label.comment', '  ']]).join(), /comment is not seeded/);
    assert.match(problems([...base, ['rels.0.type', '1168'], ['rels.0.target', A]]).join(), /without relationships/);
  });

  it('flags a comment the form does not have, and names the label, not the event', () => {
    const seed = labelSeed(base);
    const problems = checkLabelForm(labelForm({ 'edit-label.comment': { type: 'text', value: 'Chilean concert promoter' }, 'edit-label.name': { type: 'text', value: '' } }), seed);
    assert.ok(problems.includes('field "edit-label.comment" is "Chilean concert promoter", expected "Argentine concert promoter"'));
    assert.ok(problems.includes('the label name is empty'));
    assert.deepEqual(checkLabelForm({ hasForm: false }, seed), ['the label form was not found on the page']);
  });

  it('checks the created page for its name and its comment', () => {
    const seed = labelSeed(base);
    const page = (extra = {}) => ({ title: 'Arcana', comment: 'Argentine concert promoter', hrefs: [], relationships: [], ...extra });
    assert.deepEqual(checkLabelPage(page(), seed), []);
    assert.deepEqual(checkLabelPage(page({ comment: null }), seed), ['the label has comment "", expected "Argentine concert promoter"']);
    assert.deepEqual(checkLabelPage(page({ title: 'Arcana Records' }), seed), ['the label is titled "Arcana Records", expected "Arcana"']);
  });
});

describe('presented relationship', () => {
  it('is a link type the bot knows, by id or gid, shown from the event as "presented by"', () => {
    assert.equal(linkType('1168').name, 'presented');
    assert.equal(linkType('09BD2CBA-6160-408B-B191-AFEF7480CE54').name, 'presented');
    assert.equal(expectedPhrase({ type: '1168', backward: false }), 'presented by');
  });

  it('is checked in the event form: it has to be shown as "presented by" and point at the label', () => {
    const rel = parseSeed(
      new URL(`https://test.musicbrainz.org/event/create?${new URLSearchParams([['edit-event.name', 'x'], ['rels.0.type', '09bd2cba-6160-408b-b191-afef7480ce54'], ['rels.0.target', A]])}`),
      'edit-event',
    );
    const form = (phrase, href = `/label/${A}`) => ({
      hasForm: true,
      fields: { 'edit-event.name': { type: 'text', value: 'x' } },
      relationships: [{ hrefs: [href], removed: false, text: '', phrase, extra: '' }],
      links: [], errors: [], editNote: 'src', submits: [{ disabled: false }], duplicates: [],
    });
    assert.deepEqual(checkEventForm(form('presented by:'), rel), []);
    assert.deepEqual(checkEventForm(form('held at:'), rel), [`the relationship to ${A} is shown as "held at", expected "presented by"`]);
    assert.deepEqual(checkEventForm(form('presented by:', `/label/${B}`), rel), [
      `the relationship to ${A} is not in the form`,
      `the form has an unexpected relationship to ${B}`,
    ]);
  });
});
