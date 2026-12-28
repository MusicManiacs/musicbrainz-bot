// Vuelve a grabar las páginas PÚBLICAS de test/fixtures/recorded (sólo lecturas, a
// un ritmo lento por el límite de MusicBrainz). No necesita cuenta ni deja cookies.
//
//   npm run record-fixtures
//
// Las páginas que sólo se ven con sesión (forms de crear evento, series y label, form de arte, listas
// de ediciones con el editor visible) no se pueden grabar sin la cuenta del bot: están
// reconstruidas en test/helpers/fake-mb.js.
import fs from 'node:fs/promises';
import path from 'node:path';

import { chromium } from 'playwright';

const out = path.resolve('test/fixtures/recorded');
// MusicBrainz embeds public client keys (Mapbox, Sentry) in every page. They are not needed by
// the tests and secret scanners flag them, so they are redacted before saving.
const sanitize = (html) =>
  html
    .replace(/pk\.eyJ[A-Za-z0-9_.-]+/g, 'pk.REDACTED')
    .replace(/https:\/\/[a-f0-9]{16,}@([a-z0-9.]*sentry[a-z.]*\/\d+)/g, 'https://REDACTED@$1');
const UA = 'MusicManiacsBot-fixtures/0.1 (+https://github.com/MusicManiacs/musicbrainz-bot)';
const EVENT = 'd36aed22-260c-4069-92ee-d49693b309b5'; // evento con lugar, dos artistas y un link
const FESTIVAL_PART = '97cf3403-4a6f-4f9d-88a8-a71f8e89b4f6'; // Wacken Open Air 2019, Friday: Harder (`part of` su día, `held at`, `main performer` con `time`)
const FESTIVAL_EDITION = 'c436d9da-de49-4702-b2fe-647ad07fca49'; // Wacken Open Air 2019 (`parts` y `part of` su series)
const EVENT_IN_SERIES = 'a43f824a-1679-4453-9722-d9ab51fbc85a'; // MusicBrainz Summit 14 (`part of` su series, con `number`)
const SERIES_FESTIVAL = '97bbae22-34ad-44c1-99ba-bce104c73dd1'; // Wacken Open Air (tipo Festival)
const SERIES_EVENT = '8b7a542a-8cfe-48fb-be7f-bb6028554307'; // MusicBrainz Summits (tipo Event series)
const LABEL = '488e9a56-53f1-4fd2-828b-c42491f28c5e'; // Luminosity (label, con su `comment`: "Dutch concert promoter")
const EVENT_PRESENTED = '2b63d005-3954-4bde-9548-d1c2764a2ec5'; // Luminosity Presents Infinity (con la fila "presented by:")
const pages = {
  'user-bot.html': '/user/ModBot',
  'user-editor.html': '/user/rob',
  'event-with-link.html': `/event/${EVENT}`,
  'event-festival-part.html': `/event/${FESTIVAL_PART}`,
  'event-festival-edition.html': `/event/${FESTIVAL_EDITION}`,
  'event-in-series.html': `/event/${EVENT_IN_SERIES}`,
  'series-festival.html': `/series/${SERIES_FESTIVAL}`,
  'series-event.html': `/series/${SERIES_EVENT}`,
  'label-promoter.html': `/label/${LABEL}`,
  'event-presented.html': `/event/${EVENT_PRESENTED}`,
  'event-edits-logged-out.html': `/event/${EVENT}/edits`,
  'event-open-edits.html': `/event/${EVENT}/open_edits`,
};

await fs.mkdir(out, { recursive: true });
for (const [file, route] of Object.entries(pages)) {
  const res = await fetch(`https://musicbrainz.org${route}`, { headers: { 'user-agent': UA } });
  if (!res.ok) throw new Error(`${route}: HTTP ${res.status}`);
  await fs.writeFile(path.join(out, file), sanitize(await res.text()));
  console.log('recorded', file);
  await new Promise((resolve) => setTimeout(resolve, 5000));
}

// El login de metabrainz.org se arma con JS: se graba renderizado y sin los tokens de esa visita.
const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto('https://test.musicbrainz.org/login');
await page.waitForSelector('form input#username');
const html = sanitize(await page.content())
  .replace(/(id="csrf_token"[^>]*value=")[^"]*/g, '$1REDACTED')
  .replace(/"csrf_token": "[^"]*"/g, '"csrf_token": "REDACTED"')
  .replace(/state%3D[A-Za-z0-9_-]+/g, 'state%3DREDACTED')
  .replace(/code_challenge%3D[A-Za-z0-9_-]+/g, 'code_challenge%3DREDACTED');
await fs.writeFile(path.join(out, 'metabrainz-login.html'), html);
console.log('recorded metabrainz-login.html');
await browser.close();
