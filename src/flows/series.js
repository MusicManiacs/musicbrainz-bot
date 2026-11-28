import { checkSeriesForm, checkSeriesPage } from '../checks.js';
import { seriesSeedProblems } from '../seed.js';
import { snapshotSeriesForm, snapshotSeriesPage } from '../snapshots.js';
import { UUID } from './common.js';
import { createFromForm } from './create-form.js';

const MBID = /^\/series\/([0-9a-f-]{36})/i;

// kind: series — abre /series/create precargado, lo verifica con los mismos chequeos que el evento
// y devuelve el MBID del redirect a /series/<mbid>. Si MusicBrainz muestra posibles duplicados no
// envía: contesta `duplicates` con los candidatos, para que la submission vuelva al operador.
export const createSeries = (ctx, { url }) =>
  createFromForm(ctx, { url }, {
    noun: 'series',
    formName: 'edit-series',
    formSelector: 'form.edit-series',
    submitSelector: 'form.edit-series button.submit.positive',
    pathRegex: new RegExp(`^/series/(${UUID})$`, 'i'),
    historyPath: (mbid) => `/series/${mbid}/edits`,
    extraSeedProblems: seriesSeedProblems,
    snapshotForm: snapshotSeriesForm,
    checkForm: checkSeriesForm,
    snapshotPage: snapshotSeriesPage,
    checkPage: checkSeriesPage,
    duplicatesFrom: (snap) =>
      (snap.duplicates ?? []).map((d) => ({ mbid: MBID.exec(d.href.split(/[?#]/)[0])?.[1]?.toLowerCase() ?? null, name: d.name })),
  });
