import { checkEventForm, checkEventPage } from '../checks.js';
import { snapshotEventForm, snapshotEventPage } from '../snapshots.js';
import { createFromForm } from './create-form.js';
import { UUID } from './common.js';

// kind: event — abre el form de crear evento precargado, lo verifica, envía y
// devuelve el MBID y las ediciones. Nunca clickea si algo no es lo esperado.
export const createEvent = (ctx, { url }) =>
  createFromForm(ctx, { url }, {
    noun: 'event',
    formName: 'edit-event',
    formSelector: 'form.edit-event',
    submitSelector: 'form.edit-event button.submit.positive',
    pathRegex: new RegExp(`^/event/(${UUID})$`, 'i'),
    historyPath: (mbid) => `/event/${mbid}/edits`,
    snapshotForm: snapshotEventForm,
    checkForm: checkEventForm,
    snapshotPage: snapshotEventPage,
    checkPage: checkEventPage,
  });
