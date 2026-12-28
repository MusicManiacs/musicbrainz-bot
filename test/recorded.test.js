// Los parsers contra páginas que MusicBrainz sirvió de verdad (test/fixtures/recorded).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import { chromium } from 'playwright';

import { checkEventPage, checkLabelPage, checkSeriesPage, editIdsFor, isBotAccount } from '../src/checks.js';
import { parseSeed } from '../src/seed.js';
import { snapshotEdits, snapshotEventPage, snapshotLabelPage, snapshotSeriesPage, snapshotUserProfile } from '../src/snapshots.js';
import { ATTRIBUTE_TYPES, FakeMusicBrainz, LINK_TYPES, MB, RECORDED_EVENT, RECORDED_LABEL, RECORDED_PRESENTED_EVENT } from './helpers/fake-mb.js';

let browser;
let page;
const fake = new FakeMusicBrainz();
before(async () => {
  const { args, contextOptions } = await fake.start();
  browser = await chromium.launch({ args });
  const context = await browser.newContext({ locale: 'en-US', ...contextOptions });
  page = await context.newPage();
});
after(async () => {
  await browser.close();
  await fake.stop();
});

// El evento grabado: "Commonwealth Country" (2009-07-09), lugar y dos artistas.
const EVENT = {
  name: 'Commonwealth Country',
  place: '043a722b-077f-40d9-ac87-43a768e9c8a6',
  chesney: '5dca4d22-d6c8-4e70-8ca1-4543e43353c7',
  swift: '20244d07-534f-4eff-b4d4-930878889970',
  setlist: 'https://www.setlist.fm/festival/2009/commonwealth-country-2009-13d74145.html',
};
const seedFor = ({ targets, urls, name = EVENT.name }) =>
  parseSeed(
    new URL(
      `${MB}/event/create?${new URLSearchParams([
        ['edit-event.name', name],
        ...targets.flatMap((t, i) => [[`rels.${i}.type`, 'x'], [`rels.${i}.target`, t]]),
        ...urls.map((u, i) => [`edit-event.url.${i}.text`, u]),
      ])}`,
    ),
    'edit-event',
  );

describe('recorded event page', () => {
  it('finds the relationships, the place and the link that the page really shows', async () => {
    await page.goto(`${MB}/event/${RECORDED_EVENT}`);
    const seed = seedFor({ targets: [EVENT.chesney, EVENT.swift, EVENT.place], urls: [EVENT.setlist] });
    assert.deepEqual(checkEventPage(await snapshotEventPage(page), seed), []);
  });

  it('reports what the page does not have: another artist, another link, another name', async () => {
    await page.goto(`${MB}/event/${RECORDED_EVENT}`);
    const other = '99999999-9999-4999-8999-999999999999';
    const seed = seedFor({ targets: [EVENT.chesney, other], urls: ['https://example.com/nope'], name: 'Another Name' });
    const missing = checkEventPage(await snapshotEventPage(page), seed);
    assert.equal(missing.length, 3);
    assert.match(missing.join('\n'), /titled "Commonwealth Country"/);
    assert.match(missing.join('\n'), new RegExp(other));
    assert.match(missing.join('\n'), /example.com\/nope/);
  });

  it('matches a link even if MusicBrainz shows it with other scheme, www or trailing slash', async () => {
    await page.goto(`${MB}/event/${RECORDED_EVENT}`);
    const seed = seedFor({ targets: [], urls: ['http://setlist.fm/festival/2009/commonwealth-country-2009-13d74145.html/'] });
    assert.deepEqual(checkEventPage(await snapshotEventPage(page), seed), []);
  });
});

// Páginas de evento con la forma de un festival, grabadas de musicbrainz.org: una parte con su
// padre, su lugar y artistas con `time`; la edición con sus `parts`; y un evento `part of` una
// series con `number`.
const seedRels = (rels) =>
  parseSeed(
    new URL(
      `${MB}/event/create?${new URLSearchParams([
        ...rels.flatMap(([type, target, extra = []], i) => [[`rels.${i}.type`, type], [`rels.${i}.target`, target], ...extra.map(([k, v]) => [`rels.${i}.${k}`, v])]),
      ])}`,
    ),
    'edit-event',
  );
const time = (value) => [['attributes.0.type', ATTRIBUTE_TYPES.time], ['attributes.0.text_value', value]];
const number = (value) => [['attributes.0.type', '788'], ['attributes.0.text_value', value]];
const missingFor = async (route, rels) => {
  await page.goto(`${MB}${route}`);
  return checkEventPage(await snapshotEventPage(page), seedRels(rels));
};

const WACKEN = {
  part: '/event/97cf3403-4a6f-4f9d-88a8-a71f8e89b4f6', // 2019, Friday: Harder
  edition: '/event/c436d9da-de49-4702-b2fe-647ad07fca49', // 2019
  friday: 'bf059a4b-c5e0-4b06-a258-ed8ea4606509',
  stage: 'fdec8e0f-55fe-4c90-9b93-19f444de0e21',
  cradle: '7e26cbe1-b8f5-4215-af82-e43d5f8ff308',
  bodyCount: '8b12db5d-54a9-4014-9fa8-d646ac291361',
  series: '97bbae22-34ad-44c1-99ba-bce104c73dd1',
  saturday: 'dda4172d-28c2-46e8-8a0a-3e4d7923e341',
};

describe('recorded festival pages: direction and attributes', () => {
  it('a part shows its parent as \"part of\", its place, and each artist with the time it was seeded with', async () => {
    const missing = await missingFor(WACKEN.part, [
      [LINK_TYPES.parts, WACKEN.friday, [['backward', '1']]],
      [LINK_TYPES.heldAt, WACKEN.stage],
      [LINK_TYPES.mainPerformer, WACKEN.cradle, time('14:15 - 15:15')],
      [LINK_TYPES.mainPerformer, WACKEN.bodyCount, time('16:35 - 17:50')],
    ]);
    assert.deepEqual(missing, []);
  });

  it('flags a parent seeded the wrong way round: the page shows \"part of\", not \"parts\"', async () => {
    const missing = await missingFor(WACKEN.part, [[LINK_TYPES.parts, WACKEN.friday]]);
    assert.deepEqual(missing, [`the relationship to ${WACKEN.friday} is shown as \"part of\", expected \"parts\"`]);
  });

  it('flags a time that is not the one on the page, a missing time, and a start time for a range', async () => {
    const missing = await missingFor(WACKEN.part, [
      [LINK_TYPES.mainPerformer, WACKEN.cradle, time('14:15 - 15:30')],
      [LINK_TYPES.mainPerformer, WACKEN.bodyCount, time('16:35')],
    ]);
    assert.deepEqual(missing, [
      `the relationship to ${WACKEN.cradle} does not show \"time: 14:15 - 15:30\"`,
      `the relationship to ${WACKEN.bodyCount} does not show \"time: 16:35\"`,
    ]);
  });

  it('an edition shows its days as \"parts\" and its series as \"part of\"; the series has no number there', async () => {
    assert.deepEqual(await missingFor(WACKEN.edition, [[LINK_TYPES.parts, WACKEN.friday], [LINK_TYPES.parts, WACKEN.saturday], [LINK_TYPES.partOf, WACKEN.series]]), []);
    assert.deepEqual(await missingFor(WACKEN.edition, [[LINK_TYPES.parts, WACKEN.friday, [['backward', '1']]]]), [
      `the relationship to ${WACKEN.friday} is shown as \"parts\", expected \"part of\"`,
    ]);
    assert.deepEqual(await missingFor(WACKEN.edition, [[LINK_TYPES.partOf, WACKEN.series, number('21')]]), [
      `the relationship to ${WACKEN.series} does not show \"number: 21\"`,
    ]);
  });

  it('an event shows the number of its series, and 1 is not 14', async () => {
    const SUMMITS = '8b7a542a-8cfe-48fb-be7f-bb6028554307';
    assert.deepEqual(await missingFor('/event/a43f824a-1679-4453-9722-d9ab51fbc85a', [[LINK_TYPES.partOf, SUMMITS, number('14')]]), []);
    assert.deepEqual(await missingFor('/event/a43f824a-1679-4453-9722-d9ab51fbc85a', [[LINK_TYPES.partOf, SUMMITS, number('1')]]), [
      `the relationship to ${SUMMITS} does not show \"number: 1\"`,
    ]);
  });
});

// Páginas de series grabadas de musicbrainz.org: Wacken Open Air (Festival) y MusicBrainz Summits
// (Event series). Lo que el bot lee de una series creada: título, tipo y orden.
const seriesSeed = (name, type, ordering = '1') =>
  parseSeed(new URL(`${MB}/series/create?${new URLSearchParams({ 'edit-series.name': name, 'edit-series.type_id': type, 'edit-series.ordering_type_id': ordering })}`), 'edit-series');
const seriesMissing = async (id, seed) => {
  await page.goto(`${MB}/series/${id}`);
  return checkSeriesPage(await snapshotSeriesPage(page), seed);
};
const WACKEN_SERIES = '97bbae22-34ad-44c1-99ba-bce104c73dd1';
const SUMMITS = '8b7a542a-8cfe-48fb-be7f-bb6028554307';

describe('recorded series pages', () => {
  it('reads the title, the type and the ordering that the page shows', async () => {
    await page.goto(`${MB}/series/${WACKEN_SERIES}`);
    const snap = await snapshotSeriesPage(page);
    assert.deepEqual([snap.title, snap.type, snap.ordering], ['Wacken Open Air', 'Festival', 'Automatic']);
    await page.goto(`${MB}/series/${SUMMITS}`);
    const other = await snapshotSeriesPage(page);
    assert.deepEqual([other.title, other.type, other.ordering], ['MusicBrainz Summits', 'Event series', 'Automatic']);
  });

  it('finds nothing missing when the series is what was seeded', async () => {
    assert.deepEqual(await seriesMissing(WACKEN_SERIES, seriesSeed('Wacken Open Air', '8')), []);
    assert.deepEqual(await seriesMissing(SUMMITS, seriesSeed('MusicBrainz Summits', '6')), []);
  });

  it('reports a series created with another type, another ordering or another name', async () => {
    assert.deepEqual(await seriesMissing(WACKEN_SERIES, seriesSeed('Wacken Open Air', '7')), ['the series has type "Festival", expected "Tour"']);
    assert.deepEqual(await seriesMissing(WACKEN_SERIES, seriesSeed('Wacken Open Air', '8', '2')), ['the series has ordering "Automatic", expected "Manual"']);
    assert.deepEqual(await seriesMissing(SUMMITS, seriesSeed('Wacken Open Air', '6')), ['the series is titled "MusicBrainz Summits", expected "Wacken Open Air"']);
  });
});

// El label Luminosity ("Dutch concert promoter") y el evento que presentó, grabados de musicbrainz.org.
const labelSeed = (name, comment) =>
  parseSeed(new URL(`${MB}/label/create?${new URLSearchParams({ 'edit-label.name': name, 'edit-label.comment': comment })}`), 'edit-label');

describe('recorded label page', () => {
  it('reads the title and the comment that the page shows next to the name', async () => {
    await page.goto(`${MB}/label/${RECORDED_LABEL}`);
    const snap = await snapshotLabelPage(page);
    assert.deepEqual([snap.title, snap.comment], ['Luminosity', 'Dutch concert promoter']);
    assert.deepEqual(checkLabelPage(snap, labelSeed('Luminosity', 'Dutch concert promoter')), []);
  });

  it('reports a label created with another comment or another name', async () => {
    await page.goto(`${MB}/label/${RECORDED_LABEL}`);
    const snap = await snapshotLabelPage(page);
    assert.deepEqual(checkLabelPage(snap, labelSeed('Luminosity', 'concert promoter')), ['the label has comment "Dutch concert promoter", expected "concert promoter"']);
    assert.deepEqual(checkLabelPage(snap, labelSeed('Lumi', 'Dutch concert promoter')), ['the label is titled "Luminosity", expected "Lumi"']);
  });
});

describe('recorded event presented by a label', () => {
  it('shows the label as "presented by", and the page check accepts the relation the form seeds', async () => {
    assert.deepEqual(await missingFor(`/event/${RECORDED_PRESENTED_EVENT}`, [[LINK_TYPES.presented, RECORDED_LABEL]]), []);
  });

  it('flags a label that is not the one on the page, and a different phrase for the same label', async () => {
    const other = '99999999-9999-4999-8999-999999999999';
    assert.deepEqual(await missingFor(`/event/${RECORDED_PRESENTED_EVENT}`, [[LINK_TYPES.presented, other]]), [`the relationship to ${other} was not created`]);
    assert.deepEqual(await missingFor(`/event/${RECORDED_PRESENTED_EVENT}`, [[LINK_TYPES.heldAt, RECORDED_LABEL]]), [
      `the relationship to ${RECORDED_LABEL} is shown as "presented by", expected "held at"`,
    ]);
  });
});

describe('recorded edit lists', () => {
  it('reads every edit ID from the history; the editor is hidden when logged out, so none is the bot’s', async () => {
    await page.goto(`${MB}/event/${RECORDED_EVENT}/edits`);
    const edits = await snapshotEdits(page);
    assert.deepEqual(edits.map((e) => e.id), ['96376240', '96376239', '96376238', '96376237', '96376236', '96376235']);
    assert.ok(edits.every((e) => e.editor === null));
    assert.deepEqual(editIdsFor(edits, 'MusicManiacs_bot'), []);
  });

  it('reads an empty open-edits page as no edits', async () => {
    await page.goto(`${MB}/event/${RECORDED_EVENT}/open_edits`);
    assert.deepEqual(await snapshotEdits(page), []);
  });
});

describe('recorded user profiles', () => {
  it('recognises the Bot user type by its link, not by its translated text', async () => {
    await page.goto(`${MB}/user/ModBot`);
    const profile = await snapshotUserProfile(page);
    assert.equal(isBotAccount(profile), true);
    assert.deepEqual(profile.types.map((t) => t.href), ['/doc/Editor#Bot']);
  });

  it('does not take a regular editor for a bot', async () => {
    await page.goto(`${MB}/user/rob`);
    assert.equal(isBotAccount(await snapshotUserProfile(page)), false);
  });
});
