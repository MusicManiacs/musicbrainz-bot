// Lectura del DOM de MusicBrainz. Estas funciones sólo EXTRAEN datos de la
// página (corren dentro del navegador); las decisiones se toman en checks.js,
// que es código puro y se prueba aparte.

// El form de crear una entidad (`edit-event`, `edit-series`): los dos comparten el editor de
// relaciones, el de links externos, la nota de edición y el botón.
function snapshotForm(page, formClass) {
  return page.evaluate((formClass) => {
    const text = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    const form = document.querySelector(`form.${formClass}`);
    if (!form) return { hasForm: false };

    const fields = {};
    for (const el of form.querySelectorAll('input[name], select[name], textarea[name]')) {
      fields[el.name] = { type: el.type, value: el.value, checked: el.checked };
    }

    // `phrase` es el título de la fila del editor ("part of:", "main performers:"), que
    // MusicBrainz elige según la dirección; `extra` es lo que se muestra de la relación
    // además de la entidad: sus fechas y atributos, "(time: 19:00)".
    const relationships = [...form.querySelectorAll('#relationship-editor .relationship-item')].map((item) => {
      const rest = item.cloneNode(true);
      rest.querySelectorAll('a, button').forEach((n) => n.remove());
      const label = item.closest('tr')?.querySelector('th.link-phrase label');
      return {
        hrefs: [...item.querySelectorAll('a[href]')].map((a) => a.getAttribute('href')),
        removed: Boolean(item.querySelector('.rel-remove')),
        text: text(item).slice(0, 160),
        phrase: label ? text(label) : null,
        extra: text(rest),
      };
    });

    const links = [...form.querySelectorAll('#external-links-editor tr.external-link-item')].map((row) => ({
      // Con tipo elegido MusicBrainz muestra el link como <a class="url">; sin tipo, como input.
      value: row.querySelector('input.value')?.value ?? row.querySelector('a.url')?.getAttribute('href') ?? '',
      errors: [...row.querySelectorAll('.field-error')].map(text).filter(Boolean),
    }));

    const errors = [
      ...form.querySelectorAll('ul.errors li, .field-error, #relationship-editor p.error, #relationship-editor strong.error'),
    ]
      .filter((el) => !el.closest('#external-links-editor'))
      .map(text)
      .filter(Boolean);

    return {
      hasForm: true,
      fields,
      relationships,
      links,
      errors,
      editNote: form.querySelector('textarea.edit-note')?.value ?? null,
      submits: [...form.querySelectorAll('button.submit.positive')].map((b) => ({ disabled: b.disabled })),
      // "Possible duplicates": MusicBrainz los muestra con un chequeo asíncrono contra entidades de
      // nombre parecido (edit/components/PossibleDuplicates.js).
      duplicates: [...form.querySelectorAll('#possible-duplicates li a[href]')].map((a) => ({
        href: a.getAttribute('href'),
        name: text(a),
      })),
    };
  }, formClass);
}

export const snapshotEventForm = (page) => snapshotForm(page, 'edit-event');
export const snapshotSeriesForm = (page) => snapshotForm(page, 'edit-series');
export const snapshotLabelForm = (page) => snapshotForm(page, 'edit-label');

export function snapshotEventPage(page) {
  return page.evaluate(() => {
    const text = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    // Una entrada por relación: la página las lista en `table.details`, una fila por
    // título ("parts:") y las relaciones de esa fila separadas por <br>. `extra` es lo que
    // muestra además de la entidad: "(time: 16:35 - 17:50)", "(number: 14)".
    const relationships = [...document.querySelectorAll('#content table.details tr')].flatMap((tr) => {
      const th = tr.querySelector(':scope > th');
      const td = tr.querySelector(':scope > td');
      if (!th || !td) return [];
      const groups = [[]];
      for (const node of td.childNodes) {
        if (node.nodeName === 'BR') groups.push([]);
        else groups[groups.length - 1].push(node);
      }
      return groups
        .filter((nodes) => nodes.length)
        .map((nodes) => {
          const box = document.createElement('div');
          for (const node of nodes) box.appendChild(node.cloneNode(true));
          const hrefs = [...box.querySelectorAll('a[href]')].map((a) => a.getAttribute('href'));
          box.querySelectorAll('a').forEach((a) => a.remove());
          return { phrase: text(th), hrefs, extra: text(box) };
        });
    });
    return {
      title: document.querySelector('#content h1 bdi')?.textContent?.trim() ?? null,
      hrefs: [...document.querySelectorAll('#content a[href], #sidebar a[href]')].map((a) => a.getAttribute('href')),
      relationships,
    };
  });
}

// La página de una series es la de un evento (título, relaciones, links) más su tipo y su orden.
export async function snapshotSeriesPage(page) {
  const sidebar = await page.evaluate(() => ({
    type: document.querySelector('#sidebar dd.type')?.textContent?.trim() ?? null,
    ordering: document.querySelector('#sidebar dd.series-code')?.textContent?.trim() ?? null,
  }));
  return { ...(await snapshotEventPage(page)), ...sidebar };
}

// La página de un label es la de un evento (título, relaciones, links) más su `comment`, que
// MusicBrainz muestra junto al nombre: "Luminosity (Dutch concert promoter)".
export async function snapshotLabelPage(page) {
  const comment = await page.evaluate(
    () => document.querySelector('#content h1 span.comment bdi')?.textContent?.trim() ?? null,
  );
  return { ...(await snapshotEventPage(page)), comment };
}

export function snapshotEdits(page) {
  return page.evaluate(() =>
    [...document.querySelectorAll('.edit-list')].map((el) => {
      const link = el.querySelector('h2 a[href^="/edit/"]');
      const id = link?.getAttribute('href')?.match(/^\/edit\/(\d+)/)?.[1] ?? null;
      const editorHref = el.querySelector('p.subheader a[href^="/user/"]')?.getAttribute('href') ?? null;
      const editor = editorHref ? decodeURIComponent(editorHref.replace(/^\/user\//, '').split(/[/?#]/)[0]) : null;
      return { id, editor, title: link?.textContent?.trim() ?? null };
    }),
  );
}

export function snapshotUserProfile(page) {
  return page.evaluate(() => ({
    types: [...document.querySelectorAll('table.profileinfo a[href^="/doc/Editor#"]')].map((a) => ({
      href: a.getAttribute('href'),
      text: a.textContent.trim(),
    })),
  }));
}

export function snapshotArtForm(page) {
  return page.evaluate(() => {
    const visible = (el) => Boolean(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
    const form = document.querySelector('form#add-event-art');
    if (!form) return { hasForm: false };
    const submit = form.querySelector('#add-event-art-submit');
    const note = form.querySelector('textarea.edit-note');
    return {
      hasForm: true,
      hasFileInput: Boolean(form.querySelector('input.add-files[type="file"]')),
      submit: submit ? { disabled: submit.disabled } : null,
      editNote: note?.value ?? null,
      editNoteName: note?.name ?? null,
      archiveWarning: [...document.querySelectorAll('.eaa-warning')].some(visible),
    };
  });
}

export function snapshotArtUpload(page) {
  return page.evaluate(() => {
    const visible = (el) => Boolean(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
    const text = (el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    return {
      types: [...document.querySelectorAll('.event-art-type-checkboxes label')]
        .filter(visible)
        .map((label) => ({ label: text(label), checked: Boolean(label.querySelector('input.type')?.checked) })),
      errors: [...document.querySelectorAll('span.msg.error')].filter(visible).map(text),
    };
  });
}
