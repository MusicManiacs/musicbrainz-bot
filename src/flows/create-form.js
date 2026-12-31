import { editIdsOn, makeResults } from './common.js';
import { parseSeed } from '../seed.js';

// Abre el form de crear una entidad precargado, lo verifica, envía y devuelve el MBID y las
// ediciones. Nunca clickea si algo no es lo esperado. Lo comparten los kinds `event` y `series`,
// que sólo difieren en `spec`:
//   formName, formSelector, submitSelector, pathRegex (la redirección a la entidad creada),
//   historyPath(mbid), noun, snapshotForm, checkForm, snapshotPage, checkPage,
//   extraSeedProblems(seed) y, si el form puede avisar de duplicados, duplicatesFrom(snapshot).
export async function createFromForm(ctx, { url }, spec) {
  const { session, config } = ctx;
  const { page } = session;
  const mb = session.server.mb;
  const captures = [];
  const r = makeResults(captures);
  const capture = async (label) => {
    const c = await ctx.capture(page, label);
    if (c) captures.push(c);
  };
  let clicked = false;

  try {
    const seed = parseSeed(url, spec.formName);
    const seedProblems = [...seed.problems, ...(spec.extraSeedProblems?.(seed) ?? [])];
    if (seedProblems.length) return r.invalid('bad_seed', 'the seeded URL is not valid; nothing was sent', seedProblems);

    await session.goto(url.href);
    try {
      await page.waitForSelector(spec.formSelector, { timeout: config.navigationTimeoutMs });
    } catch {
      await capture('before');
      return r.invalid('form_not_found', `the ${spec.noun} form did not load; nothing was sent`);
    }
    if (seed.rels.length) {
      // El editor de relaciones carga después del form; si no llega, el chequeo lo informa.
      await page
        .waitForFunction(
          (n) => document.querySelectorAll('#relationship-editor .relationship-item').length >= n,
          seed.rels.length,
          { timeout: 15000 },
        )
        .catch(() => {});
    }
    if (spec.duplicatesFrom) {
      // MusicBrainz busca entidades de nombre parecido después de cargar el form y, si hay,
      // pide una desambiguación y una confirmación que el bot no tiene: no puede enviar.
      await page
        .waitForFunction(
          (submit) => {
            const button = document.querySelector(submit);
            return Boolean(document.querySelector('#possible-duplicates li')) || Boolean(button && !button.disabled);
          },
          spec.submitSelector,
          { timeout: 15000 },
        )
        .catch(() => {});
    }

    const snapshot = await spec.snapshotForm(page);
    const duplicates = spec.duplicatesFrom?.(snapshot) ?? [];
    if (duplicates.length) {
      await capture('before');
      return { ...r.invalid('possible_duplicates', `MusicBrainz shows possible duplicates; the ${spec.noun} was not created`), status: 'duplicates', candidates: duplicates };
    }
    const problems = spec.checkForm(snapshot, seed);
    await capture('before');
    if (problems.length) return r.invalid('form_check_failed', 'the form is not the expected one; nothing was sent', problems);

    if (ctx.dryRun) return r.invalid('dry_run', 'dry run: the form passed every check; nothing was sent');

    await ctx.waitBeforeSubmit();
    clicked = true;
    const landed = page.waitForURL((u) => u.origin === mb && spec.pathRegex.test(u.pathname), {
      timeout: config.submitTimeoutMs,
      waitUntil: 'domcontentloaded',
    });
    landed.catch(() => {});
    // Sólo cuenta un 429 a la navegación que dispara este click.
    session.rateLimit = null;
    await page.locator(spec.submitSelector).click();
    try {
      await landed;
    } catch {
      await capture('after');
      const snap = await spec.snapshotForm(page).catch(() => ({ hasForm: false }));
      if (snap.hasForm && snap.errors.length) {
        return r.invalid('server_rejected', 'MusicBrainz returned the form with errors; no edit was entered', snap.errors);
      }
      // El 429 lo responde el proxy de MusicBrainz antes de que el envío llegue al servidor: no se
      // creó nada. El servicio lo responde como 503 rate_limited y quien llama reintenta más tarde.
      if (session.rateLimit !== null) {
        return r.invalid('rate_limited_on_submit', `MusicBrainz answered 429 Too Many Requests to Enter edit; no ${spec.noun} was created`);
      }
      return r.uncertain('no_redirect', `Enter edit was clicked but the redirect to the new ${spec.noun} never arrived`);
    }

    const mbid = spec.pathRegex.exec(new URL(page.url()).pathname)[1].toLowerCase();
    await capture('after');

    // Desde acá la entidad existe: nada de lo que falle puede perder el MBID.
    let verification;
    try {
      const missing = spec.checkPage(await spec.snapshotPage(page), seed);
      verification = { ok: missing.length === 0, missing };
    } catch (error) {
      verification = { ok: false, missing: [`could not verify the ${spec.noun} page: ${error.message}`] };
    }
    const warnings = [];
    let editIds = [];
    try {
      editIds = await editIdsOn(session, spec.historyPath(mbid));
      if (!editIds.length) warnings.push(`no edits by the bot account were found in the ${spec.noun} edit history`);
    } catch (error) {
      warnings.push(`could not read the ${spec.noun} edit history: ${error.message}`);
    }
    return r.created({ mbid, edit_ids: editIds, verification, warnings });
  } catch (error) {
    if (clicked) {
      await capture('after').catch(() => {});
      return r.uncertain('unexpected_error', `${error.message}`);
    }
    return r.invalid(error.code ?? 'unexpected_error', error.message);
  }
}
