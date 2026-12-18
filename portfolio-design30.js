(() => {
  const backend = 'https://oxanibefzqwwsbywvxte.supabase.co';
  const userId = 'f9723906-f0e7-4bdb-9c29-4060322ab473';
  const challengeId = '6dc908c3-f703-4678-a31b-36ef725300a5';
  const dialog = document.querySelector('#design30-viewer');
  const grid = dialog.querySelector('.design30-grid');
  const status = dialog.querySelector('.design30-status');
  const folderPreview = document.querySelector('.design30-folder img');
  const imageBase = `${backend}/storage/v1/object/public/submissions/${userId}/`;
  let currentSignature;
  let refreshing = false;
  let timer;

  function localize(russian, english) {
    return document.documentElement.lang === 'en' ? english : russian;
  }

  async function getWorks() {
    const works = [];
    let cursor = null;
    do {
      // Use the same anonymous, read-only profile feed as Design30.
      const response = await fetch(`${backend}/rest/v1/rpc/get_user_submissions`, {
        method: 'POST',
        headers: {
          apikey: 'sb_publishable_eDGWa9OYBJNlmhnm1IL_jw_o0oI2lzE',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          p_user_id: userId,
          p_after_created_at: cursor?.created_at ?? null,
          p_after_id: cursor?.id ?? null,
          p_after_likes_count: null,
          p_locale: 'ru',
          p_sort: 'newest',
          p_color: null,
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!response.ok) throw new Error('Design30 feed unavailable');
      const page = await response.json();
      const last = page.at(-1);
      if (!last || cursor?.id === last.id) break;
      works.push(...page);
      cursor = last;
    } while (true);

    return works
      .filter(work => work.challenge_id === challengeId && work.user_id === userId && work.status === 'published')
      .map(work => ({
        id: work.id,
        day: Number(work.challenge_day_label?.match(/\d+/)?.[0]),
        title: work.challenge_prompt?.match(/^\*\*(.+?)\*\*/)?.[1] || work.title,
        preview: work.preview_image_url || work.image_url,
      }))
      .filter(work => /^[0-9a-f-]{36}$/.test(work.id) && work.preview?.startsWith(imageBase))
      .sort((first, second) => (second.day || 0) - (first.day || 0));
  }

  function render(works) {
    const signature = JSON.stringify([document.documentElement.lang, works]);
    if (signature === currentSignature) return;

    const cards = works.map(work => {
      const link = document.createElement('a');
      link.className = 'design30-work';
      link.href = `https://www.design30.club/ru/work/${work.id}`;
      link.target = '_blank';
      link.rel = 'noopener';

      const preview = document.createElement('img');
      preview.src = work.preview;
      preview.alt = '';
      preview.loading = 'lazy';
      const day = document.createElement('small');
      if (work.day) day.textContent = localize(`День ${work.day}`, `Day ${work.day}`);
      const title = document.createElement('strong');
      title.textContent = work.title;
      link.append(preview, day, title);
      return link;
    });
    grid.replaceChildren(...cards);
    if (works.length) folderPreview.src = works[0].preview;
    currentSignature = signature;
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    if (!currentSignature) status.textContent = localize('Загружаю работы…', 'Loading work…');
    try {
      const works = await getWorks();
      render(works);
      status.textContent = works.length ? '' : localize('Работы пока не опубликованы.', 'No published work yet.');
    } catch {
      status.textContent = currentSignature
        ? localize('Не удалось обновить работы.', 'Could not refresh the work.')
        : localize('Работы не загрузились. Их можно открыть в профиле Design30.', 'Work could not load. Open the Design30 profile to view it.');
    } finally {
      refreshing = false;
    }
  }

  dialog.addEventListener('toggle', () => {
    clearInterval(timer);
    if (dialog.open) {
      refresh();
      timer = setInterval(refresh, 60000);
    }
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && dialog.open) refresh();
  });
})();
