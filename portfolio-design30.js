(() => {
  const backend = 'https://oxanibefzqwwsbywvxte.supabase.co';
  const userId = 'f9723906-f0e7-4bdb-9c29-4060322ab473';
  const challengeId = '6dc908c3-f703-4678-a31b-36ef725300a5';
  const dialog = document.querySelector('#design30-viewer');
  const grid = dialog.querySelector('.design30-grid');
  const challenges = dialog.querySelector('.design30-challenges');
  const gallery = dialog.querySelector('[data-design30-gallery]');
  const project = dialog.querySelector('.design30-project');
  const projectTitle = project.querySelector('h2');
  const projectMedia = project.querySelector('.design30-project-media');
  const brief = project.querySelector('.design30-brief');
  let activeWorkId;
  let galleryScroll = 0;
  let overviewRequested = false;
  const status = dialog.querySelector('.design30-status');
  const folderPreviews = [...document.querySelectorAll('.design30-folder .folder-preview')];
  let latestWorks;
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
        media: work.image_url?.startsWith(imageBase) ? work.image_url : null,
        brief: work.challenge_prompt?.trim().replace(/^\*\*[^\n]+?\*\*\s*/, '') || '',
      }))
      .filter(work => /^[0-9a-f-]{36}$/.test(work.id) && work.preview?.startsWith(imageBase))
      .sort((first, second) => (second.day || 0) - (first.day || 0));
  }

  function dayLabel(work) {
    return work.day ? localize(`День ${work.day}`, `Day ${work.day}`) : '';
  }

  function makeMedia(work, fullSize = false) {
    const source = work.media || work.preview;
    if (/\.(mp4|webm|mov)(?:[?#]|$)/i.test(source)) {
      const video = document.createElement('video');
      video.poster = work.preview === source ? '' : work.preview;
      video.muted = true;
      video.loop = true;
      video.autoplay = true;
      video.playsInline = true;
      video.preload = 'metadata';
      video.src = source;
      return video;
    }
    const image = document.createElement('img');
    image.src = fullSize || /\.gif(?:[?#]|$)/i.test(source) ? source : work.preview;
    image.alt = fullSize ? work.title : '';
    image.loading = fullSize || /\.gif(?:[?#]|$)/i.test(source) ? 'eager' : 'lazy';
    return image;
  }

  function dateLabel(work) {
    return work.day ? localize(`${work.day} дек.`, `Dec ${work.day}`) : '';
  }

  function updateSelection() {
    challenges.querySelectorAll('button').forEach(button => {
      if (button.dataset.workId === activeWorkId) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    });
  }

  function openWork(work, focusTitle = true) {
    if (!activeWorkId) galleryScroll = dialog.scrollTop;
    activeWorkId = work.id;
    overviewRequested = false;
    updateSelection();
    projectTitle.textContent = work.title;
    project.querySelectorAll('.design30-prev, .design30-next').forEach(button => {
      button.disabled = latestWorks.length < 2;
    });
    project.querySelector('.design30-original').href = `https://www.design30.club/ru/work/${work.id}`;
    const paragraphs = work.brief ? work.brief.split(/\n\s*\n/).map(text => {
      const paragraph = document.createElement('p');
      paragraph.textContent = text.replace(/\*\*/g, '');
      return paragraph;
    }) : [];
    brief.hidden = !paragraphs.length;
    brief.querySelector('.design30-brief-text').replaceChildren(...paragraphs);
    projectMedia.replaceChildren(makeMedia(work, true));
    gallery.hidden = true;
    project.hidden = false;
    dialog.setAttribute('aria-labelledby', 'design30-project-title');
    dialog.removeAttribute('aria-label');
    dialog.scrollTop = 0;
    if (focusTitle) projectTitle.focus({ preventScroll: true });
  }

  function stepWork(direction) {
    const index = latestWorks?.findIndex(work => work.id === activeWorkId) ?? -1;
    if (index < 0 || latestWorks.length < 2) return;
    const nextIndex = (index + direction + latestWorks.length) % latestWorks.length;
    openWork(latestWorks[nextIndex]);
  }

  function closeWork() {
    projectMedia.replaceChildren();
    project.hidden = true;
    gallery.hidden = false;
    dialog.removeAttribute('aria-labelledby');
    dialog.setAttribute('aria-label', 'Design30');
    dialog.scrollTop = galleryScroll;
    grid.querySelector(`[data-work-id="${activeWorkId}"]`)?.focus({ preventScroll: true });
    activeWorkId = null;
    overviewRequested = true;
    updateSelection();
  }

  function render(works) {
    const signature = JSON.stringify([document.documentElement.lang, works]);
    if (signature === currentSignature) return;

    const cards = works.map(work => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'design30-work';
      button.dataset.workId = work.id;
      button.addEventListener('click', () => openWork(work));

      button.setAttribute('aria-label', [dayLabel(work), work.title].filter(Boolean).join(' · '));
      button.append(makeMedia(work));
      enablePointerTilt(button, button, .55);
      return button;
    });
    grid.replaceChildren(...cards);
    const rows = works.map(work => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'design30-challenge';
      button.dataset.workId = work.id;
      button.setAttribute('aria-label', [dayLabel(work), work.title, dateLabel(work)].filter(Boolean).join(' · '));

      const thumb = document.createElement('span');
      thumb.className = 'design30-challenge-thumb';
      const preview = document.createElement(/\.(mp4|webm|mov)(?:[?#]|$)/i.test(work.preview) ? 'video' : 'img');
      if (preview.tagName === 'VIDEO') {
        preview.muted = true;
        preview.playsInline = true;
        preview.preload = 'metadata';
      } else {
        preview.alt = '';
        preview.loading = 'lazy';
      }
      preview.src = work.preview;
      thumb.append(preview);

      const title = document.createElement('span');
      title.className = 'design30-challenge-name';
      title.textContent = work.title;
      const date = document.createElement('span');
      date.className = 'design30-challenge-date';
      date.textContent = dateLabel(work);
      button.append(thumb, title, date);
      button.addEventListener('click', () => {
        if (activeWorkId !== work.id) openWork(work, false);
      });
      return button;
    });
    const focusedId = challenges.contains(document.activeElement) ? document.activeElement.dataset.workId : null;
    challenges.replaceChildren(...rows);
    if (focusedId) challenges.querySelector(`[data-work-id="${focusedId}"]`)?.focus({ preventScroll: true });
    if (activeWorkId && !works.some(work => work.id === activeWorkId)) {
      closeWork();
      overviewRequested = false;
    }
    updateSelection();
    currentSignature = signature;
  }

  async function refresh() {
    if (refreshing) return;
    refreshing = true;
    if (!currentSignature) status.textContent = localize('Загружаю работы…', 'Loading work…');
    try {
      const works = await getWorks();
      latestWorks = works;
      folderPreviews.forEach((card, index) => {
        const work = works[index];
        card.hidden = !work;
        if (work) card.querySelector('img').src = work.preview;
      });
      if (dialog.open) {
        render(works);
        if (!activeWorkId && !overviewRequested && works.length) openWork(works[0], false);
      }
      status.textContent = works.length ? '' : localize('Работы пока не опубликованы.', 'No published work yet.');
    } catch {
      status.textContent = currentSignature
        ? localize('Не удалось обновить работы.', 'Could not refresh the work.')
        : localize('Работы не загрузились. Их можно открыть в профиле Design30.', 'Work could not load. Open the Design30 profile to view it.');
    } finally {
      refreshing = false;
    }
  }

  project.querySelector('.design30-return').addEventListener('click', closeWork);
  project.querySelector('.design30-prev').addEventListener('click', () => stepWork(-1));
  project.querySelector('.design30-next').addEventListener('click', () => stepWork(1));
  project.addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    stepWork(event.key === 'ArrowLeft' ? -1 : 1);
  });
  dialog.addEventListener('cancel', event => {
    if (!activeWorkId) return;
    event.preventDefault();
    closeWork();
  });
  dialog.addEventListener('close', () => {
    if (activeWorkId) closeWork();
    overviewRequested = false;
  });

  dialog.addEventListener('toggle', () => {
    clearInterval(timer);
    if (dialog.open) {
      if (latestWorks) {
        render(latestWorks);
        if (!activeWorkId && !overviewRequested && latestWorks.length) openWork(latestWorks[0], false);
      }
      refresh();
      timer = setInterval(refresh, 60000);
    }
  });
  window.portfolioReady.then(refresh);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && dialog.open) refresh();
  });
})();

window.portfolioReady.then(() => {
  const intro = document.querySelector('.portfolio-intro');
  const text = intro.querySelector('.portfolio-intro-text');
  const letters = Array.from(text.getAttribute('aria-label'));
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let timer;

  function type(position) {
    if (!intro.open) return;
    text.textContent = letters.slice(0, position).join('');
    timer = position < letters.length
      ? setTimeout(() => type(position + 1), 32)
      : setTimeout(() => intro.close(), 1800);
  }

  intro.addEventListener('click', () => intro.close());
  intro.addEventListener('close', () => clearTimeout(timer), { once: true });
  intro.showModal();
  type(reducedMotion ? letters.length : 0);
});
