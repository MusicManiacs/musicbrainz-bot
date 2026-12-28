// Lee la URL precargada de un form de MusicBrainz y la convierte en lo que el
// bot espera encontrar en la página. MusicBrainz precarga los forms con query
// params (`edit-event.name=...`, `rels.0.type=...&rels.0.target=<mbid>`,
// `edit-event.url.0.text=...`); la URL es la única fuente de verdad.

const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isGuid = (value) => GUID.test(value ?? '');

// Lo que el bot sabe verificar de una relación precargada. `rels.N.type` y
// `rels.N.attributes.M.type` aceptan el id numérico o el gid (MusicBrainz acepta los
// dos), así que cada entrada se busca por cualquiera.
//
// `phrase(backward)` es el texto que el editor de relaciones y la página del evento
// muestran como título de la fila ("part of:", "main performers:"), visto desde el
// evento. MusicBrainz lo elige con link_phrase / reverse_link_phrase según la
// dirección: con tipos de entidad distintos la dirección sale sola, y sólo `parts`
// (evento → evento) depende de `rels.N.backward`.
// Fuente: t/sql/initial.sql de musicbrainz-server (5a68314) y las páginas grabadas
// de test/fixtures/recorded.
const LINK_TYPES = [
  { id: '794', gid: 'e2c6f697-07dc-38b1-be0b-83d740165532', name: 'held at', phrase: () => 'held at' },
  { id: '798', gid: '936c7c95-3156-3889-a062-8a0cd57f8946', name: 'main performer', phrase: () => 'main performers' },
  { id: '802', gid: '707d947d-9563-328a-9a7d-0c5b9c3a9791', name: 'part of', phrase: () => 'part of' },
  { id: '818', gid: '65742183-b25c-469e-b094-ff6739e6699c', name: 'parts', phrase: (backward) => (backward ? 'part of' : 'parts') },
  // evento → label: el label que presenta el evento (la productora). Desde el evento se lee "presented by".
  { id: '1168', gid: '09bd2cba-6160-408b-b191-afef7480ce54', name: 'presented', phrase: () => 'presented by' },
];
const ATTRIBUTE_TYPES = [
  { id: '788', gid: 'a59c5830-5ec7-38fe-9a21-c7ea54f6650a', name: 'number' },
  { id: '830', gid: 'ebd303c3-7f57-452a-aa3b-d780ebad868d', name: 'time' },
];
const find = (list, key) => list.find((t) => t.id === key || t.gid === key?.toLowerCase()) ?? null;
export const linkType = (key) => find(LINK_TYPES, key);
export const attributeType = (key) => find(ATTRIBUTE_TYPES, key);

// El título de fila que tiene que mostrar el form para esta relación, o null si el
// tipo no es uno de los que el bot conoce.
export const expectedPhrase = (rel) => linkType(rel.type)?.phrase(rel.backward) ?? null;

// Cómo muestra MusicBrainz un atributo de texto: "time: 19:00".
export const attributeText = (attr) => `${attributeType(attr.type).name}: ${attr.text_value}`;

// Tipos de series de eventos y órdenes que el bot sabe crear y verificar, por id (t/sql/initial.sql de
// musicbrainz-server, series_type y series_ordering_type). Cualquier otro id es una duda.
export const SERIES_TYPES = { 6: 'Event series', 7: 'Tour', 8: 'Festival', 9: 'Run', 12: 'Residency', 15: 'Award ceremony' };
export const SERIES_ORDERINGS = { 1: 'Automatic', 2: 'Manual' };

// Lo que tiene que traer la URL de /series/create: MusicBrainz exige nombre, tipo y orden, y el
// bot sólo crea series de eventos (el resto no sabría verificarlo después).
export function seriesSeedProblems(seed) {
  const problems = [];
  const { fields } = seed;
  if (!String(fields['edit-series.name'] ?? '').trim()) problems.push('the series name is not seeded');
  if (!(fields['edit-series.type_id'] in SERIES_TYPES)) problems.push('"edit-series.type_id" must be the id of an event series type');
  if (!(fields['edit-series.ordering_type_id'] in SERIES_ORDERINGS)) problems.push('"edit-series.ordering_type_id" must be 1 (Automatic) or 2 (Manual)');
  // La series se crea sola: las relaciones (la edición `part of` la series) van en el form del evento.
  if (seed.rels.length) problems.push('a series is created without relationships');
  return problems;
}

// Lo que tiene que traer la URL de /label/create: el nombre y la `comment` que lo distingue de otros
// labels del mismo nombre ("Argentine concert promoter"). Se crea sola: la relación `presented` va en
// el form del evento.
export function labelSeedProblems(seed) {
  const problems = [];
  const { fields } = seed;
  if (!String(fields['edit-label.name'] ?? '').trim()) problems.push('the label name is not seeded');
  if (!String(fields['edit-label.comment'] ?? '').trim()) problems.push('the label comment is not seeded (it tells the label apart from namesakes)');
  if (seed.rels.length) problems.push('a label is created without relationships');
  return problems;
}

const byIndex = (a, b) => Number(a) - Number(b);

export function parseSeed(url, formName) {
  const fields = {};
  const rels = {};
  const relAttrs = {};
  const urls = {};
  const problems = [];
  const seen = new Set();
  const urlKey = new RegExp(`^${formName}\\.url\\.(\\d+)\\.(text|link_type_id)$`);

  for (const [key, value] of url.searchParams) {
    // MusicBrainz rechaza un campo repetido ("field must contain a single value").
    if (seen.has(key)) problems.push(`seeded parameter "${key}" is repeated`);
    seen.add(key);

    let m;
    if ((m = key.match(/^rels\.(\d+)\.(type|target)$/))) {
      (rels[m[1]] ??= {})[m[2]] = value.trim();
    } else if ((m = key.match(/^rels\.(\d+)\.backward$/))) {
      // MusicBrainz lo lee como un booleano de Perl: vacío y "0" son falso.
      (rels[m[1]] ??= {}).backward = !['', '0'].includes(value.trim());
    } else if ((m = key.match(/^rels\.(\d+)\.attributes\.(\d+)\.(type|text_value)$/))) {
      (rels[m[1]] ??= {});
      ((relAttrs[m[1]] ??= {})[m[2]] ??= {})[m[3]] = value.trim();
    } else if ((m = key.match(urlKey))) {
      (urls[m[1]] ??= {})[m[2]] = value.trim();
    } else if (key.startsWith(`${formName}.`)) {
      fields[key] = value;
    }
  }

  const relList = Object.keys(rels).sort(byIndex).map((i) => ({
    type: rels[i].type ?? null,
    target: rels[i].target ?? null,
    backward: rels[i].backward ?? false,
    attributes: Object.keys(relAttrs[i] ?? {}).sort(byIndex).map((j) => ({
      type: relAttrs[i][j].type ?? null,
      text_value: relAttrs[i][j].text_value ?? '',
    })),
  }));
  relList.forEach((rel, i) => {
    // Un target que no es un MBID es texto: el editor lo muestra sin entidad.
    if (!isGuid(rel.target)) problems.push(`relationship ${i} does not point to an entity (target is not an MBID)`);
    if (!rel.type) problems.push(`relationship ${i} has no type`);
    // Sin el tipo, el bot no sabe cuál es la dirección que MusicBrainz va a mostrar.
    if (rel.backward && !linkType(rel.type)) problems.push(`relationship ${i} is seeded backward, but its type is not one the bot can verify`);
    rel.attributes.forEach((attr, j) => {
      if (!attributeType(attr.type)) problems.push(`relationship ${i} attribute ${j} is not a type the bot can verify (only time and number)`);
      else if (!attr.text_value) problems.push(`relationship ${i} attribute ${j} (${attributeType(attr.type).name}) has no value`);
    });
  });

  const urlKeys = Object.keys(urls).sort(byIndex);
  const urlList = urlKeys.map((i) => urls[i].text ?? '');
  urlKeys.forEach((key, i) => {
    if (!urls[key].text) problems.push(`external link ${i} has no URL`);
  });
  const untypedUrls = urlKeys.flatMap((key, i) => (urls[key].text && !urls[key].link_type_id ? [i] : []));

  return { fields, rels: relList, urls: urlList, untypedUrls, problems };
}

// Compara URLs sin importar esquema, `www.`, barra final ni fragmento: MusicBrainz
// limpia algunos links al cargarlos (p. ej. agrega `www.` o saca la barra).
export function normalizeUrl(raw) {
  const text = String(raw ?? '').trim();
  try {
    const u = new URL(text);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    return `${host}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return text.toLowerCase();
  }
}
