import { checkLabelForm, checkLabelPage } from '../checks.js';
import { labelSeedProblems } from '../seed.js';
import { snapshotLabelForm, snapshotLabelPage } from '../snapshots.js';
import { UUID } from './common.js';
import { createFromForm } from './create-form.js';

const MBID = /^\/label\/([0-9a-f-]{36})/i;

// kind: label — abre /label/create precargado (nombre y `comment`), lo verifica con los mismos chequeos
// que la series y devuelve el MBID del redirect a /label/<mbid>. Si MusicBrainz muestra posibles
// duplicados no envía: contesta `duplicates` con los candidatos, para que la submission vuelva al operador.
export const createLabel = (ctx, { url }) =>
  createFromForm(ctx, { url }, {
    noun: 'label',
    formName: 'edit-label',
    formSelector: 'form.edit-label',
    submitSelector: 'form.edit-label button.submit.positive',
    pathRegex: new RegExp(`^/label/(${UUID})$`, 'i'),
    historyPath: (mbid) => `/label/${mbid}/edits`,
    extraSeedProblems: labelSeedProblems,
    snapshotForm: snapshotLabelForm,
    checkForm: checkLabelForm,
    snapshotPage: snapshotLabelPage,
    checkPage: checkLabelPage,
    duplicatesFrom: (snap) =>
      (snap.duplicates ?? []).map((d) => ({ mbid: MBID.exec(d.href.split(/[?#]/)[0])?.[1]?.toLowerCase() ?? null, name: d.name })),
  });
