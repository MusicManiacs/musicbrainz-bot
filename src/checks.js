// Decisiones del bot sobre lo que ve en MusicBrainz. Código puro: recibe lo que
// extrajo snapshots.js y devuelve una lista de problemas. Lista vacía = se puede
// enviar. "Ante la duda, no envía": cualquier diferencia con lo precargado cuenta.
import { attributeText, expectedPhrase, linkType, normalizeUrl, SERIES_ORDERINGS, SERIES_TYPES } from './seed.js';

const ENTITY_HREF = /^\/(artist|place|area|series|label|recording|release|release-group|work|event|instrument)\/([0-9a-f-]{36})$/i;
const nl = (s) => String(s ?? '').replace(/\r\n/g, '\n').trim();

function entityMbids(hrefs) {
  return hrefs
    .map((h) => ENTITY_HREF.exec(h.split(/[?#]/)[0]))
    .filter(Boolean)
    .map((m) => m[2].toLowerCase());
}

const phraseOf = (s) => String(s ?? '').replace(/\s+/g, ' ').replace(/:\s*$/, '').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Un atributo se muestra entero, entre paréntesis o separado por comas: "time: 12:40"
// no es "(time: 12:40 - 13:00)".
const showsAttribute = (extra, attr) =>
  new RegExp(`(?:^|[(,\\s])${escapeRe(attributeText(attr))}(?=\\)|,\\s|$)`).test(String(extra ?? '').replace(/\s+/g, ' '));

// En qué difiere una relación que muestra MusicBrainz (`shown`: su título de fila y lo que
// muestra además de la entidad) de la precargada: la dirección, que MusicBrainz expresa
// con el título ("parts" o "part of"), y cada atributo.
function relationshipProblems(shown, rel) {
  const problems = [];
  const phrase = expectedPhrase(rel);
  if (phrase && phraseOf(shown.phrase) !== phrase) problems.push(`is shown as "${phraseOf(shown.phrase)}", expected "${phrase}"`);
  for (const attr of rel.attributes) {
    if (!showsAttribute(shown.extra, attr)) problems.push(`does not show "${attributeText(attr)}"`);
  }
  return problems;
}

// Los forms de crear evento y de crear series se verifican igual: `form` es el prefijo de sus
// campos (`edit-event`) y `noun` cómo se los nombra en los problemas.
function checkCreateForm(snap, seed, { form, noun }) {
  if (!snap.hasForm) return [`the ${noun} form was not found on the page`];
  const problems = [];

  // Campos precargados: tienen que estar y tener exactamente el valor pedido.
  for (const [name, expected] of Object.entries(seed.fields)) {
    const field = snap.fields[name];
    if (!field) {
      problems.push(`seeded field "${name}" is missing from the form`);
    } else if (field.type === 'checkbox') {
      const want = ['1', 'on', 'true'].includes(expected.toLowerCase());
      if (field.checked !== want) problems.push(`field "${name}" is ${field.checked ? 'checked' : 'unchecked'}, expected ${want ? 'checked' : 'unchecked'}`);
    } else if (nl(field.value) !== nl(expected)) {
      problems.push(`field "${name}" is "${nl(field.value)}", expected "${nl(expected)}"`);
    }
  }
  if (!nl(snap.fields[`${form}.name`]?.value)) problems.push(`the ${noun} name is empty`);
  if (!nl(snap.editNote)) problems.push('the edit note is empty (it must carry the sources)');

  // Relaciones: cada una tiene que apuntar a una entidad y ser la pedida.
  // Además de la entidad, cada una tiene que mostrar la dirección y los atributos pedidos.
  const shown = snap.relationships.filter((r) => !r.removed).map((r) => ({ ...r, mbid: entityMbids(r.hrefs)[0] ?? null }));
  const unresolved = shown.filter((r) => !r.mbid).length;
  if (unresolved > 0) problems.push(`${unresolved} relationship(s) in the form do not point to an entity`);
  const remaining = shown.filter((r) => r.mbid);
  for (const rel of seed.rels) {
    const mbid = rel.target?.toLowerCase();
    let at = remaining.findIndex((r) => r.mbid === mbid && !relationshipProblems(r, rel).length);
    if (at < 0) at = remaining.findIndex((r) => r.mbid === mbid);
    if (at < 0) {
      problems.push(`the relationship to ${rel.target} is not in the form`);
      continue;
    }
    for (const problem of relationshipProblems(remaining[at], rel)) problems.push(`the relationship to ${rel.target} ${problem}`);
    remaining.splice(at, 1);
  }
  for (const r of remaining) problems.push(`the form has an unexpected relationship to ${r.mbid}`);

  // Links externos: cada source precargada tiene que estar.
  const shownLinks = snap.links.filter((l) => l.value.trim());
  const shownUrls = shownLinks.map((l) => normalizeUrl(l.value));
  for (const url of seed.urls) {
    if (!shownUrls.includes(normalizeUrl(url))) problems.push(`the external link ${url} is not in the form`);
  }
  for (const link of shownLinks) {
    for (const error of link.errors) problems.push(`external link ${link.value}: ${error}`);
  }

  for (const error of snap.errors) problems.push(`form error: ${error}`);

  if (snap.submits.length !== 1) problems.push(`expected one "Enter edit" button, found ${snap.submits.length}`);
  else if (snap.submits[0].disabled) problems.push('the "Enter edit" button is disabled');

  return problems;
}

export const checkEventForm = (snap, seed) => checkCreateForm(snap, seed, { form: 'edit-event', noun: 'event' });
export const checkSeriesForm = (snap, seed) => checkCreateForm(snap, seed, { form: 'edit-series', noun: 'series' });
export const checkLabelForm = (snap, seed) => checkCreateForm(snap, seed, { form: 'edit-label', noun: 'label' });

// Qué falta en la página de la entidad ya creada. Lista vacía = quedó todo.
function checkCreatedPage(snap, seed, { form, noun }) {
  const missing = [];
  const wantedName = seed.fields[`${form}.name`];
  if (wantedName && nl(snap.title) !== nl(wantedName)) {
    missing.push(`the ${noun} is titled "${nl(snap.title)}", expected "${nl(wantedName)}"`);
  }
  const shown = entityMbids(snap.hrefs);
  const entries = (snap.relationships ?? []).map((e) => ({ ...e, mbid: entityMbids(e.hrefs)[0] ?? null }));
  for (const rel of seed.rels) {
    if (!rel.target) continue;
    const mbid = rel.target.toLowerCase();
    if (!linkType(rel.type)) {
      // Un tipo que el bot no conoce: sólo puede verificar que la entidad esté en la página.
      if (!shown.includes(mbid)) missing.push(`the relationship to ${rel.target} was not created`);
      continue;
    }
    const same = entries.filter((e) => e.mbid === mbid);
    if (same.some((e) => !relationshipProblems(e, rel).length)) continue;
    if (!same.length) missing.push(`the relationship to ${rel.target} was not created`);
    else for (const problem of relationshipProblems(same[0], rel)) missing.push(`the relationship to ${rel.target} ${problem}`);
  }
  const external = snap.hrefs.filter((h) => /^https?:/i.test(h)).map(normalizeUrl);
  for (const url of seed.urls) {
    if (!external.includes(normalizeUrl(url))) missing.push(`the link ${url} was not created`);
  }
  return missing;
}

export const checkEventPage = (snap, seed) => checkCreatedPage(snap, seed, { form: 'edit-event', noun: 'event' });

// Además del nombre, los links y las relaciones, la series tiene que haber quedado con el tipo y el orden pedidos.
export function checkSeriesPage(snap, seed) {
  const missing = checkCreatedPage(snap, seed, { form: 'edit-series', noun: 'series' });
  const type = SERIES_TYPES[seed.fields['edit-series.type_id']];
  if (type && nl(snap.type) !== type) missing.push(`the series has type "${nl(snap.type)}", expected "${type}"`);
  const ordering = SERIES_ORDERINGS[seed.fields['edit-series.ordering_type_id']];
  if (ordering && nl(snap.ordering) !== ordering) missing.push(`the series has ordering "${nl(snap.ordering)}", expected "${ordering}"`);
  return missing;
}

// Además del nombre, el label tiene que haber quedado con la `comment` pedida: es lo que lo distingue
// de los homónimos, y lo que busca después Bot::LiveCheck#check_organizer.
export function checkLabelPage(snap, seed) {
  const missing = checkCreatedPage(snap, seed, { form: 'edit-label', noun: 'label' });
  const wanted = seed.fields['edit-label.comment'];
  if (wanted && nl(snap.comment) !== nl(wanted)) missing.push(`the label has comment "${nl(snap.comment)}", expected "${nl(wanted)}"`);
  return missing;
}

// IDs (numéricos, ascendentes) de las ediciones de `username` en una lista de ediciones.
export function editIdsFor(edits, username) {
  const who = username.toLowerCase();
  return edits
    .filter((e) => e.id && e.editor && e.editor.toLowerCase() === who)
    .map((e) => e.id)
    .sort((a, b) => Number(a) - Number(b));
}

export function isBotAccount(profile) {
  return profile.types.some((t) => t.href === '/doc/Editor#Bot');
}

// Poster = 1 in event_art_archive.art_type.
const POSTER_ART_TYPE_ID = '1';

export function checkArtForm(snap, seed) {
  if (!snap.hasForm) return ['the add event art form was not found on the page'];
  const problems = [];
  if (!snap.hasFileInput) problems.push('the file input was not found');
  if (!snap.submit) problems.push('the "Enter edit" button was not found');
  if (!nl(snap.editNote)) problems.push('the edit note is empty');
  for (const [name, expected] of Object.entries(seed.fields)) {
    // The server seeds the art type as the userscript reads it; the bot only uploads posters.
    if (name === 'add-event-art.type_id') {
      if (expected !== POSTER_ART_TYPE_ID) problems.push(`seeded art type "${expected}" is not Poster (${POSTER_ART_TYPE_ID})`);
    } else if (name !== snap.editNoteName) problems.push(`seeded field "${name}" is not a field of this form`);
    else if (nl(snap.editNote) !== nl(expected)) problems.push(`the edit note is not the seeded one`);
  }
  if (snap.archiveWarning) problems.push('the Internet Archive reports difficulties; adding images is unlikely to work');
  return problems;
}

// Después de elegir el archivo: que se ofrezca el tipo Poster y quede sólo ese.
export function checkArtTypes(upload) {
  const problems = [...upload.errors.map((e) => `upload error: ${e}`)];
  const poster = upload.types.filter((t) => t.label === 'Poster');
  if (poster.length !== 1) problems.push('the "Poster" art type is not offered by the form');
  else if (!poster[0].checked) problems.push('the "Poster" type is not selected');
  const others = upload.types.filter((t) => t.label !== 'Poster' && t.checked);
  if (others.length) problems.push(`other art types are selected: ${others.map((t) => t.label).join(', ')}`);
  return problems;
}
