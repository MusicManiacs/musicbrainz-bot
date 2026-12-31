// Un "MusicBrainz" para tests: un servidor HTTPS local (con redirects, formularios y
// cookies de verdad) al que Chromium resuelve test.musicbrainz.org y
// test.metabrainz.org. Cualquier otro host falla al resolver, así que ningún test
// puede llegar a internet.
//
// - Páginas GRABADAS (test/fixtures/recorded, tal cual las sirvió MusicBrainz):
//   login de metabrainz.org, perfiles de usuario, páginas de evento y de ediciones.
// - Páginas RECONSTRUIDAS (acá abajo): las que sólo se ven con sesión iniciada —
//   el form de crear evento, el de add-event-art, y las listas de ediciones con el
//   editor visible. Se escribieron a mano con el mismo DOM (clases, ids, `name`) que
//   renderiza musicbrainz-server (commit 42caf9a), porque grabarlas pide la cuenta
//   del bot, que todavía no existe. El smoke test en vivo cubre esa diferencia.
//
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const RECORDED = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/recorded');
const recorded = (name) => fs.readFileSync(path.join(RECORDED, name), 'utf8');

export const MB = 'https://test.musicbrainz.org';
export const AUTH = 'https://test.metabrainz.org';
export const LINK_TYPES = {
  mainPerformer: '936c7c95-3156-3889-a062-8a0cd57f8946',
  heldAt: 'e2c6f697-07dc-38b1-be0b-83d740165532',
  partOf: '707d947d-9563-328a-9a7d-0c5b9c3a9791', // evento → series
  parts: '65742183-b25c-469e-b094-ff6739e6699c', // evento → evento
  presented: '09bd2cba-6160-408b-b191-afef7480ce54', // evento → label: "presented by"
};
export const ATTRIBUTE_TYPES = {
  number: 'a59c5830-5ec7-38fe-9a21-c7ea54f6650a',
  time: 'ebd303c3-7f57-452a-aa3b-d780ebad868d',
};

// Cómo muestra MusicBrainz cada relación vista desde el evento que se crea (t/sql/initial.sql,
// link_phrase / reverse_link_phrase). Con tipos de entidad distintos la dirección sale sola;
// sólo `parts` (evento → evento) depende de `rels.N.backward`.
const REL_TYPES = [
  { id: '794', gid: LINK_TYPES.heldAt, target: 'place', phrase: () => 'held at' },
  { id: '798', gid: LINK_TYPES.mainPerformer, target: 'artist', phrase: () => 'main performers' },
  { id: '802', gid: LINK_TYPES.partOf, target: 'series', phrase: () => 'part of' },
  { id: '818', gid: LINK_TYPES.parts, target: 'event', phrase: (backward) => (backward ? 'part of' : 'parts') },
  { id: '1168', gid: LINK_TYPES.presented, target: 'label', phrase: () => 'presented by' },
];
const ATTRIBUTE_NAMES = { 788: 'number', [ATTRIBUTE_TYPES.number]: 'number', 830: 'time', [ATTRIBUTE_TYPES.time]: 'time' };

// Las relaciones precargadas en la URL, como las entiende MusicBrainz: `ignoreBackward` y
// `dropAttributes` simulan un form que no las respeta.
function seededRels(params, { ignoreBackward = false, dropAttributes = false } = {}) {
  const rels = {};
  for (const [key, value] of params) {
    let m;
    if ((m = key.match(/^rels\.(\d+)\.(type|target)$/))) (rels[m[1]] ??= {})[m[2]] = value;
    else if ((m = key.match(/^rels\.(\d+)\.backward$/))) (rels[m[1]] ??= {}).backward = Boolean(value) && value !== '0';
    else if ((m = key.match(/^rels\.(\d+)\.attributes\.(\d+)\.(type|text_value)$/))) {
      (((rels[m[1]] ??= {}).attrs ??= {})[m[2]] ??= {})[m[3]] = value;
    }
  }
  return Object.keys(rels).sort((a, b) => a - b).map((i) => {
    const rel = rels[i];
    const type = REL_TYPES.find((t) => t.id === rel.type || t.gid === rel.type);
    const backward = !ignoreBackward && Boolean(rel.backward);
    const attrs = dropAttributes
      ? []
      : Object.keys(rel.attrs ?? {}).sort((a, b) => a - b).map((j) => rel.attrs[j])
          .filter((a) => ATTRIBUTE_NAMES[a.type])
          .map((a) => `${ATTRIBUTE_NAMES[a.type]}: ${a.text_value ?? ''}`);
    return { target: rel.target, kind: type?.target ?? 'artist', phrase: type?.phrase(backward) ?? null, attrs };
  });
}
const byPhrase = (rels) => {
  const groups = new Map();
  for (const rel of rels) groups.set(rel.phrase, [...(groups.get(rel.phrase) ?? []), rel]);
  return groups;
};
export const RECORDED_EVENT = 'd36aed22-260c-4069-92ee-d49693b309b5';
// Páginas de series grabadas de musicbrainz.org: Wacken Open Air (Festival, 27 eventos) y MusicBrainz
// Summits (Event series).
const RECORDED_SERIES = {
  '97bbae22-34ad-44c1-99ba-bce104c73dd1': 'series-festival.html',
  '8b7a542a-8cfe-48fb-be7f-bb6028554307': 'series-event.html',
};
const SERIES_TYPE_NAMES = { 6: 'Event series', 7: 'Tour', 8: 'Festival', 9: 'Run', 12: 'Residency', 15: 'Award ceremony' };
const SERIES_ORDERING_NAMES = { 1: 'Automatic', 2: 'Manual' };
// Un label grabado de musicbrainz.org (Luminosity, "Dutch concert promoter") y el evento que presentó
// (Luminosity Presents Infinity, con la fila "presented by:").
export const RECORDED_LABEL = '488e9a56-53f1-4fd2-828b-c42491f28c5e';
export const RECORDED_PRESENTED_EVENT = '2b63d005-3954-4bde-9548-d1c2764a2ec5';
// Otras páginas de evento grabadas, con la forma de un festival: una parte (Wacken 2019, Friday:
// Harder), su edición, y un evento `part of` una series con `number` (MusicBrainz Summit 14).
const RECORDED_EVENTS = {
  '97cf3403-4a6f-4f9d-88a8-a71f8e89b4f6': 'event-festival-part.html',
  'c436d9da-de49-4702-b2fe-647ad07fca49': 'event-festival-edition.html',
  'a43f824a-1679-4453-9722-d9ab51fbc85a': 'event-in-series.html',
  [RECORDED_PRESENTED_EVENT]: 'event-presented.html',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const page = (body, header = '') =>
  `<!DOCTYPE html><html lang="en"><body><div class="header">${header}</div>${body}</body></html>`;
const GUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export class FakeMusicBrainz {
  constructor({ username = 'MusicManiacs_bot', password = 'correct horse', displayName, ...behavior } = {}) {
    this.username = username;
    this.displayName = displayName ?? username; // lo que muestra el menú de la cuenta
    this.password = password;
    this.behavior = {
      submit: 'ok', // ok | validation_error | no_redirect | rate_limited (429 al POST, como el proxy)
      art: 'ok', // ok | upload_error | submit_error | hang
      archiveWarning: false,
      omitFields: [],
      formErrors: [],
      dropFromEventPage: [],
      seriesDuplicates: [], // [{ mbid, name }]: lo que muestra \"Possible duplicates\" en /series/create
      labelDuplicates: [], // [{ mbid, name }]: lo que muestra \"Possible duplicates\" en /label/create
      labelPageComment: null, // la comment con la que queda el label creado (por defecto la pedida)
      seriesPageType: null, // el tipo con el que queda la series creada (por defecto el pedido)
      ignoreBackward: false, // el form y la página muestran `parts` aunque se pida `backward`
      dropAttributes: false, // el form no muestra los atributos de las relaciones
      dropAttributesFromEventPage: false, // el evento creado no los tiene
      loginRateLimited: false, // el login responde 429 Too Many Requests (con Retry-After)
      formRateLimited: false, // GET /event/create responde 429 Too Many Requests
      ...behavior,
    };
    this.loggedIn = false;
    this.logins = 0;
    this.loginAttempts = 0; // POST al form de login, acepten o no
    this.posts = []; // POST /event/create recibidos
    this.uploads = []; // POST de arte recibidos
    this.created = new Map(); // mbid -> { search, name }
    this.seriesPosts = []; // POST /series/create recibidos
    this.createdSeries = new Map(); // mbid -> { search, name }
    this.labelPosts = []; // POST /label/create recibidos
    this.createdLabels = new Map(); // mbid -> { search, name }
    this.openEdits = new Map(); // mbid -> [{id, editor}]
    this.nextEdit = 5000;
    this.sessionExpiresOnNextForm = false;
  }

  expireSession() {
    this.sessionExpiresOnNextForm = true;
  }

  // Levanta el servidor y devuelve lo que hay que pasarle a Chromium.
  async start() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-mb-'));
    const key = path.join(dir, 'key.pem');
    const cert = path.join(dir, 'cert.pem');
    execFileSync('openssl', [
      'req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2',
      '-keyout', key, '-out', cert, '-subj', '/CN=test.musicbrainz.org',
      '-addext', 'subjectAltName=DNS:test.musicbrainz.org,DNS:test.metabrainz.org',
    ], { stdio: 'ignore' });
    this.server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, (req, res) => {
      this.handle(req, res).catch((error) => {
        res.writeHead(500).end(String(error.stack));
      });
    });
    await new Promise((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    const { port } = this.server.address();
    fs.rmSync(dir, { recursive: true, force: true });
    return {
      args: [
        `--host-resolver-rules=MAP test.musicbrainz.org 127.0.0.1:${port}, MAP test.metabrainz.org 127.0.0.1:${port}, MAP * ~NOTFOUND`,
      ],
      contextOptions: { ignoreHTTPSErrors: true },
    };
  }

  async stop() {
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }

  async handle(req, res) {
    const origin = `https://${req.headers.host.split(':')[0]}`;
    const url = new URL(req.url, origin);
    const method = req.method;
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    const html = (body, status = 200) => {
      res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
      res.end(body);
    };
    const redirect = (to) => {
      res.writeHead(302, { location: to });
      res.end();
    };

    if (origin === AUTH) {
      if (url.pathname !== '/login') return html('not found', 404);
      if (method === 'POST') {
        this.loginAttempts += 1;
        if (this.behavior.loginRateLimited) {
          res.writeHead(429, { 'content-type': 'text/html; charset=utf-8', 'retry-after': '120' });
          return res.end('<h1>429 Too Many Requests</h1>');
        }
        const form = new URLSearchParams(bodyText);
        if (form.get('username') === this.username && form.get('password') === this.password) {
          this.loggedIn = true;
          this.logins += 1;
          return redirect(`${MB}/`);
        }
        return html(recorded('metabrainz-login.html').replace('<form', '<div class="alert alert-danger">Incorrect username or password</div><form'));
      }
      return html(recorded('metabrainz-login.html'));
    }
    if (origin !== MB) return html('unknown host', 404);

    const p = url.pathname;
    if (p === '/login') return redirect(this.loggedIn ? `${MB}/` : `${AUTH}/login?next=%2Foauth2%2Fauthorize`);
    if (p === '/') return html(this.home());

    let m;
    if ((m = p.match(/^\/user\/([^/]+)$/))) {
      const name = decodeURIComponent(m[1]);
      return html(recorded(name === 'ModBot' ? 'user-bot.html' : 'user-editor.html'));
    }

    // Páginas grabadas del evento de ejemplo (sólo lectura).
    if (p === `/event/${RECORDED_EVENT}`) return html(recorded('event-with-link.html'));
    if ((m = p.match(new RegExp(`^/event/(${GUID})$`))) && RECORDED_EVENTS[m[1]]) return html(recorded(RECORDED_EVENTS[m[1]]));
    if (p === `/event/${RECORDED_EVENT}/edits`) return html(recorded('event-edits-logged-out.html'));
    if (p === `/event/${RECORDED_EVENT}/open_edits`) return html(recorded('event-open-edits.html'));

    if ((m = p.match(new RegExp(`^/series/(${GUID})$`))) && RECORDED_SERIES[m[1]]) return html(recorded(RECORDED_SERIES[m[1]]));
    if (p === `/label/${RECORDED_LABEL}`) return html(recorded('label-promoter.html'));

    // Desde acá hace falta sesión.
    const needsLogin = new RegExp(`^/event/(create|${GUID}(/(edits|open_edits|add-event-art|event-art))?)$|^/series/(create|${GUID}/edits)$|^/label/(create|${GUID}/edits)$|^/ws/js/`);
    if (needsLogin.test(p)) {
      if (this.sessionExpiresOnNextForm && p === '/event/create') {
        this.sessionExpiresOnNextForm = false;
        this.loggedIn = false;
      }
      if (!this.loggedIn) return redirect(`${AUTH}/login?next=%2Foauth2%2Fauthorize`);
    }

    if (p === '/label/create') {
      if (method === 'POST') return this.submitLabel(url, bodyText, html, redirect);
      return html(this.labelForm(url));
    }
    if ((m = p.match(new RegExp(`^/label/(${GUID})$`)))) return html(this.labelPage(m[1]), this.createdLabels.has(m[1]) ? 200 : 404);
    if ((m = p.match(new RegExp(`^/label/(${GUID})/edits$`)))) return html(this.editsPage(this.createdLabels.has(m[1]) ? [{ id: 7001, editor: this.username }] : []));

    if (p === '/series/create') {
      if (method === 'POST') return this.submitSeries(url, bodyText, html, redirect);
      return html(this.seriesForm(url));
    }
    if ((m = p.match(new RegExp(`^/series/(${GUID})$`)))) return html(this.seriesPage(m[1]), this.createdSeries.has(m[1]) ? 200 : 404);
    if ((m = p.match(new RegExp(`^/series/(${GUID})/edits$`)))) return html(this.editsPage(this.createdSeries.has(m[1]) ? [{ id: 6001, editor: this.username }] : []));

    if (p === '/event/create' && method === 'GET' && this.behavior.formRateLimited) {
      res.writeHead(429, { 'content-type': 'text/html; charset=utf-8' });
      return res.end('<h1>429 Too Many Requests</h1>');
    }
    if (p === '/event/create') {
      if (method === 'POST') return this.submitEvent(url, bodyText, html, redirect);
      return html(this.eventForm(url));
    }
    if ((m = p.match(new RegExp(`^/event/(${GUID})$`)))) return html(this.eventPage(m[1]), this.created.has(m[1]) ? 200 : 404);
    if ((m = p.match(new RegExp(`^/event/(${GUID})/edits$`)))) return html(this.editsPage(this.eventEdits(m[1])));
    if ((m = p.match(new RegExp(`^/event/(${GUID})/open_edits$`)))) return html(this.editsPage(this.openEdits.get(m[1]) ?? []));
    if ((m = p.match(new RegExp(`^/event/(${GUID})/add-event-art$`)))) return html(this.artForm(m[1], url));
    if (new RegExp(`^/event/${GUID}/event-art$`).test(p)) return html(page('<div id="content"><h1>Event art</h1></div>'));
    if ((m = p.match(new RegExp(`^/ws/js/event-art-upload/(${GUID})$`)))) return this.upload(m[1], bodyText, res);

    return html('not found', 404);
  }

  home() {
    const header = this.loggedIn
      ? `<ul class="menu"><li class="account" tabindex="-1"><span class="menu-header">${esc(this.displayName)}&nbsp;▾</span></li></ul>`
      : '<ul class="menu"><li><a href="/login">Log in</a></li></ul>';
    return page('<div id="content"><h1>MusicBrainz</h1></div>', header);
  }

  // ---- crear evento -------------------------------------------------------

  eventForm(url, extraErrors = []) {
    const params = [...url.searchParams];
    const omit = new Set(this.behavior.omitFields);
    const rows = [];
    for (const [key, value] of params) {
      if (!key.startsWith('edit-event.') || key.includes('.url.') || omit.has(key)) continue;
      if (key === 'edit-event.edit_note') continue;
      if (key === 'edit-event.type_id') {
        const options = [1, 2, 3].map((i) => `<option value="${i}"${String(i) === value ? ' selected' : ''}>type ${i}</option>`);
        rows.push(`<div class="row"><select name="${key}"><option value="">-</option>${options.join('')}</select></div>`);
      } else {
        rows.push(`<div class="row"><input type="text" name="${key}" id="id-${key}" value="${esc(value)}"></div>`);
      }
    }
    if (!omit.has('edit-event.name') && !params.some(([k]) => k === 'edit-event.name')) {
      rows.push('<div class="row"><input type="text" name="edit-event.name" value=""></div>');
    }

    const relRows = [...byPhrase(seededRels(params, this.behavior)).entries()].map(([phrase, group]) => {
      const items = group.map(({ kind, target, attrs }) => {
        if (!new RegExp(`^${GUID}$`, 'i').test(target ?? '')) {
          return `<div class="relationship-item"><span class="rel-add"><span class="no-value">${esc(target ?? 'no entity')}</span></span></div><p class="error">You must select a relationship type and target entity for every relationship.</p>`;
        }
        const shown = attrs.length ? ` (${esc(attrs.join(', '))})` : '';
        return `<div class="relationship-item"><span class="rel-add"><a class="wrap-anywhere" href="/${kind}/${target}" target="_blank"><bdi>${kind} ${target.slice(0, 4)}</bdi></a>${shown}</span></div>`;
      });
      const label = phrase ? `<label>${phrase}:</label>` : '<label><span class="no-value">no type:</span></label>';
      return `<tr><th class="link-phrase">${label}</th><td class="relationship-list">${items.join('')}</td></tr>`;
    });

    const urls = {};
    for (const [key, value] of params) {
      const m = key.match(/^edit-event\.url\.(\d+)\.(text|link_type_id)$/);
      if (m) (urls[m[1]] ??= {})[m[2]] = value;
    }
    // Como MusicBrainz: con tipo, el link se dibuja como <a class="url">; sin tipo queda en un input
    // y "Enter edit" se deshabilita.
    const untyped = Object.values(urls).some((u) => u.text && !u.link_type_id);
    const linkRows = Object.keys(urls).sort().map((i) => urls[i].link_type_id
      ? `<tr class="external-link-item"><td><a class="url" href="${esc(urls[i].text)}">${esc(urls[i].text)}</a></td></tr>`
      : `<tr class="external-link-item"><td><input class="value with-button" type="text" value="${esc(urls[i].text ?? '')}"></td></tr>`);
    linkRows.push('<tr class="external-link-item"><td><input class="value with-button" type="text" value=""></td></tr>');

    const note = params.find(([k]) => k === 'edit-event.edit_note')?.[1] ?? '';
    const errors = [...this.behavior.formErrors, ...extraErrors];
    return page(`<div id="content"><h1>Add event</h1>
      <form class="edit-event" method="post">
        ${rows.join('\n')}
        ${errors.length ? `<ul class="errors">${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
        <fieldset id="relationship-editor"><div class="relationship-editor-fieldset-content"><table class="rel-editor-table"><tbody>${relRows.join('')}</tbody></table></div></fieldset>
        <table class="row-form" id="external-links-editor"><tbody>${linkRows.join('')}</tbody></table>
        <fieldset class="editnote"><textarea class="edit-note" name="edit-event.edit_note">${esc(note)}</textarea></fieldset>
        <div class="row no-label buttons"><button class="submit positive" type="submit"${untyped ? ' disabled' : ''}>Enter edit</button></div>
      </form></div>`);
  }

  // ---- crear series ---------------------------------------------------------

  seriesForm(url, extraErrors = []) {
    const params = [...url.searchParams];
    const select = (key, value, options) =>
      `<div class=\"row\"><select name=\"${key}\"><option value=\"\">-</option>${Object.entries(options).map(([id, name]) => `<option value=\"${id}\"${id === value ? ' selected' : ''}>${name}</option>`).join('')}</select></div>`;
    const rows = [];
    for (const [key, value] of params) {
      if (!key.startsWith('edit-series.') || key.includes('.url.') || key === 'edit-series.edit_note') continue;
      if (key === 'edit-series.type_id') rows.push(select(key, value, SERIES_TYPE_NAMES));
      else if (key === 'edit-series.ordering_type_id') rows.push(select(key, value, SERIES_ORDERING_NAMES));
      else rows.push(`<div class=\"row\"><input type=\"text\" name=\"${key}\" id=\"id-${key}\" value=\"${esc(value)}\"></div>`);
    }
    const duplicates = this.behavior.seriesDuplicates;
    const urls = params.filter(([k]) => /^edit-series\.url\.\d+\.text$/.test(k)).map(([, v]) => v);
    const linkRows = [...urls, ''].map((u) => `<tr class=\"external-link-item\"><td><input class=\"value with-button\" type=\"text\" value=\"${esc(u)}\"></td></tr>`);
    const note = params.find(([k]) => k === 'edit-series.edit_note')?.[1] ?? '';
    const errors = [...this.behavior.formErrors, ...extraErrors];
    // Con duplicados, MusicBrainz pide una desambiguación y una confirmación, y deja el botón sin habilitar.
    const dupes = duplicates.length
      ? `<div><h3>Possible duplicates</h3><p>We found the following entities with very similar names:</p><ul>${duplicates.map((d) => `<li><a href=\"/series/${d.mbid}\" target=\"_blank\"><bdi>${esc(d.name)}</bdi></a></li>`).join('')}</ul></div>`
      : '';
    return page(`<div id=\"content\"><h1>Add series</h1>
      <form class=\"edit-series\" method=\"post\">
        ${rows.join('\n')}
        <div class=\"row no-label\"><div id=\"possible-duplicates\">${dupes}</div></div>
        ${errors.length ? `<ul class=\"errors\">${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
        <fieldset id=\"relationship-editor\"><div class=\"relationship-editor-fieldset-content\"><table class=\"rel-editor-table\"><tbody></tbody></table></div></fieldset>
        <table class=\"row-form\" id=\"external-links-editor\"><tbody>${linkRows.join('')}</tbody></table>
        <fieldset class=\"editnote\"><textarea class=\"edit-note\" name=\"edit-series.edit_note\">${esc(note)}</textarea></fieldset>
        <div class=\"row no-label buttons\"><button class=\"submit positive\" type=\"submit\"${duplicates.length ? ' disabled=\"disabled\"' : ''}>Enter edit</button></div>
      </form></div>`);
  }

  submitSeries(url, body, html, redirect) {
    this.seriesPosts.push({ search: url.search, body, at: Date.now() });
    const mode = this.behavior.submit;
    if (mode === 'validation_error') return html(this.seriesForm(url, ['Required field.']));
    if (mode === 'no_redirect') return html(page('<div id=\"content\"><h1>Service unavailable</h1></div>'));
    const mbid = `00000000-0000-4000-9000-${String(this.created.size + this.createdSeries.size + 1).padStart(12, '0')}`;
    this.createdSeries.set(mbid, { search: url.search, name: url.searchParams.get('edit-series.name') });
    return redirect(`${MB}/series/${mbid}`);
  }

  seriesPage(mbid) {
    const series = this.createdSeries.get(mbid);
    if (!series) return page('<div id=\"content\"><h1>Not found</h1></div>');
    const params = new URLSearchParams(series.search);
    const type = this.behavior.seriesPageType ?? SERIES_TYPE_NAMES[params.get('edit-series.type_id')] ?? '';
    const ordering = SERIES_ORDERING_NAMES[params.get('edit-series.ordering_type_id')] ?? '';
    const links = [...params]
      .filter(([key]) => /^edit-series\.url\.\d+\.text$/.test(key))
      .map(([, value]) => `<span></span><a class=\"wrap-anywhere\" href=\"${esc(value)}\"><bdi>${esc(value)}</bdi></a><br/>`);
    const details = links.length ? `<table class=\"details\"><tbody><tr><th>official homepages:</th><td>${links.join('')}</td></tr></tbody></table>` : '';
    return page(`<div id=\"content\"><div class=\"seriesheader\"><h1><a href=\"/series/${mbid}\"><bdi>${esc(series.name)}</bdi></a></h1><p class=\"subheader\"><span class=\"prefix\">~</span> <!-- -->${esc(type)}</p></div>${details}</div>
      <div id=\"sidebar\"><h2 class=\"series-information\">Series information</h2><dl class=\"properties\"><dt>Type:</dt><dd class=\"type\">${esc(type)}</dd><dt>Ordering type:</dt><dd class=\"series-code\">${esc(ordering)}</dd></dl></div>`);
  }

  // ---- crear label ----------------------------------------------------------

  labelForm(url, extraErrors = []) {
    const params = [...url.searchParams];
    const rows = params
      .filter(([key]) => key.startsWith('edit-label.') && !key.includes('.url.') && key !== 'edit-label.edit_note' && !this.behavior.omitFields.includes(key))
      .map(([key, value]) => `<div class="row"><input type="text" name="${key}" id="id-${key}" value="${esc(value)}"></div>`);
    const duplicates = this.behavior.labelDuplicates;
    const urls = params.filter(([k]) => /^edit-label\.url\.\d+\.text$/.test(k)).map(([, v]) => v);
    const linkRows = [...urls, ''].map((u) => `<tr class="external-link-item"><td><input class="value with-button" type="text" value="${esc(u)}"></td></tr>`);
    const note = params.find(([k]) => k === 'edit-label.edit_note')?.[1] ?? '';
    const errors = [...this.behavior.formErrors, ...extraErrors];
    const dupes = duplicates.length
      ? `<div><h3>Possible duplicates</h3><p>We found the following entities with very similar names:</p><ul>${duplicates.map((d) => `<li><a href="/label/${d.mbid}" target="_blank"><bdi>${esc(d.name)}</bdi></a></li>`).join('')}</ul></div>`
      : '';
    return page(`<div id="content"><h1>Add label</h1>
      <form class="edit-label" method="post">
        ${rows.join('\n')}
        <div class="row no-label"><div id="possible-duplicates">${dupes}</div></div>
        ${errors.length ? `<ul class="errors">${errors.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>` : ''}
        <fieldset id="relationship-editor"><div class="relationship-editor-fieldset-content"><table class="rel-editor-table"><tbody></tbody></table></div></fieldset>
        <table class="row-form" id="external-links-editor"><tbody>${linkRows.join('')}</tbody></table>
        <fieldset class="editnote"><textarea class="edit-note" name="edit-label.edit_note">${esc(note)}</textarea></fieldset>
        <div class="row no-label buttons"><button class="submit positive" type="submit"${duplicates.length ? ' disabled="disabled"' : ''}>Enter edit</button></div>
      </form></div>`);
  }

  submitLabel(url, body, html, redirect) {
    this.labelPosts.push({ search: url.search, body, at: Date.now() });
    const mode = this.behavior.submit;
    if (mode === 'validation_error') return html(this.labelForm(url, ['Required field.']));
    if (mode === 'no_redirect') return html(page('<div id="content"><h1>Service unavailable</h1></div>'));
    const mbid = `00000000-0000-4000-a000-${String(this.created.size + this.createdSeries.size + this.createdLabels.size + 1).padStart(12, '0')}`;
    this.createdLabels.set(mbid, { search: url.search, name: url.searchParams.get('edit-label.name') });
    return redirect(`${MB}/label/${mbid}`);
  }

  // Como la grabada: el nombre y, al lado, la `comment` entre paréntesis.
  labelPage(mbid) {
    const label = this.createdLabels.get(mbid);
    if (!label) return page('<div id="content"><h1>Not found</h1></div>');
    const params = new URLSearchParams(label.search);
    const comment = this.behavior.labelPageComment ?? params.get('edit-label.comment') ?? '';
    return page(`<div id="content"><div class="wrap-anywhere labelheader"><h1><a href="/label/${mbid}"><bdi>${esc(label.name)}</bdi></a> <span class="comment">(<bdi>${esc(comment)}</bdi>)</span></h1><p class="subheader"><span class="prefix">~</span> Label</p></div></div><div id="sidebar"></div>`);
  }

  submitEvent(url, body, html, redirect) {
    this.posts.push({ search: url.search, body, at: Date.now() });
    const mode = this.behavior.submit;
    if (mode === 'validation_error') return html(this.eventForm(url, ['Required field.']));
    if (mode === 'no_redirect') return html(page('<div id="content"><h1>Service unavailable</h1></div>'));
    if (mode === 'rate_limited') return html('<h1>429 Too Many Requests</h1>', 429);
    const mbid = `00000000-0000-4000-8000-${String(this.created.size + 1).padStart(12, '0')}`;
    this.created.set(mbid, { search: url.search, name: url.searchParams.get('edit-event.name') });
    return redirect(`${MB}/event/${mbid}`);
  }

  eventPage(mbid) {
    const event = this.created.get(mbid);
    if (!event) return page('<div id="content"><h1>Not found</h1></div>');
    const params = new URLSearchParams(event.search);
    const drop = new Set(this.behavior.dropFromEventPage);
    const rels = seededRels(params, {
      ignoreBackward: this.behavior.ignoreBackward,
      dropAttributes: this.behavior.dropAttributesFromEventPage,
    }).filter((rel) => !drop.has(rel.target));
    const tables = [...byPhrase(rels).entries()].map(([phrase, group]) => {
      const items = group.map(({ kind, target, attrs }) =>
        `<span class="${kind}link"></span><a class="wrap-anywhere" href="/${kind}/${target}"><bdi>x</bdi></a>${attrs.length ? ` <!-- -->(${esc(attrs.join(', '))})<!-- -->` : ''}<br/>`);
      return `<table class="details"><tbody><tr><th>${phrase ?? 'other'}:</th><td>${items.join('')}</td></tr></tbody></table>`;
    });
    const links = [...params]
      .filter(([key, value]) => /^edit-event\.url\.\d+\.text$/.test(key) && !drop.has(value))
      .map(([, value]) => `<span></span><a class="wrap-anywhere" href="${esc(value)}"><bdi>${esc(value)}</bdi></a><br/>`);
    if (links.length) tables.push(`<table class="details"><tbody><tr><th>official homepages:</th><td>${links.join('')}</td></tr></tbody></table>`);
    return page(`<div id="content"><div class="eventheader"><h1><a href="/event/${mbid}"><bdi>${esc(event.name)}</bdi></a> (2026-12-14)</h1></div>
      ${tables.join('')}</div><div id="sidebar"></div>`);
  }

  eventEdits(mbid) {
    if (!this.created.has(mbid)) return [];
    return [
      { id: 5001, editor: this.username },
      { id: 5002, editor: this.username },
      { id: 5003, editor: 'someone_else' }, // una edición ajena en la misma entidad
    ];
  }

  editsPage(edits) {
    const blocks = edits.map(({ id, editor }) => `<div class="edit-list"><div class="edit-header applied edit-add">
      <h2><a href="/edit/${id}"><bdi>Edit #${id} - Add relationship</bdi></a></h2>
      <p class="subheader"><span class="prefix">~</span> Edit by <a href="/user/${encodeURIComponent(editor)}"><bdi>${esc(editor)}</bdi></a></p></div></div>`);
    return page(`<div id="content"><h1>Edits</h1><div id="edits"><form action="/edit/enter_votes" method="post">${blocks.join('')}</form></div></div>`);
  }

  // ---- add event art ------------------------------------------------------

  artForm(mbid, url) {
    const note = url.searchParams.get('add-event-art.edit_note') ?? '';
    const warning = this.behavior.archiveWarning
      ? '<div><div class="eaa-warning">The Internet Archive is currently experiencing difficulties.</div></div>'
      : '<div style="display:none"><div class="eaa-warning">warning</div></div>';
    return page(`<div id="content"><h2>Add event art</h2>
      ${warning}
      <form id="add-event-art" class="event-art" action="/event/${mbid}/add-event-art" method="post">
        <input style="position:absolute;top:0;left:-1000px" class="add-files" accept="image/png,image/jpeg,image/gif" type="file" name="files[]" multiple="multiple">
        <div id="rows"></div>
        <fieldset class="editnote"><textarea class="edit-note" name="add-event-art.edit_note">${esc(note)}</textarea></fieldset>
        <div class="row no-label buttons"><button id="add-event-art-submit" type="submit" disabled="disabled" class="submit positive">Enter edit</button></div>
      </form></div>
      <script>
        // Imita lo que hace edit/MB/Art.js al elegir el archivo y al enviar.
        const input = document.querySelector('input.add-files');
        const submit = document.getElementById('add-event-art-submit');
        input.addEventListener('change', () => {
          document.getElementById('rows').innerHTML =
            '<ul class="event-art-type-checkboxes"><li><label><input type="checkbox" class="type" value="1"><span>Poster</span></label></li>' +
            '<li><label><input type="checkbox" class="type" value="2"><span>Other</span></label></li></ul><span class="msg">&nbsp;</span>';
          submit.disabled = false;
        });
        submit.addEventListener('click', async (event) => {
          event.preventDefault();
          const types = [...document.querySelectorAll('input.type:checked')].map((i) => i.nextElementSibling.textContent);
          const file = input.files[0];
          const res = await fetch('/ws/js/event-art-upload/${mbid}', { method: 'POST', body: JSON.stringify({ types, name: file.name, size: file.size }) });
          const text = await res.text();
          if (res.ok) { location.href = '/event/${mbid}/event-art'; return; }
          document.getElementById('rows').insertAdjacentHTML('beforeend', '<span class="msg error">' + text + '</span>');
        });
      </script>`);
  }

  upload(mbid, body, res) {
    this.uploads.push({ mbid, body: JSON.parse(body || '{}') });
    const mode = this.behavior.art;
    if (mode === 'hang') return; // nunca responde
    const reply = (status, text) => {
      res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8' });
      res.end(text);
    };
    if (mode === 'upload_error') return reply(500, '⚠ Error uploading image');
    if (mode === 'submit_error') return reply(500, '⚠ Error creating edit');
    const list = this.openEdits.get(mbid) ?? [];
    this.nextEdit += 1;
    list.push({ id: this.nextEdit, editor: this.username });
    this.openEdits.set(mbid, list);
    return reply(200, 'ok');
  }
}
