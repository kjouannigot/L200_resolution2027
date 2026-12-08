(() => {
  const state = {
    sessionId: '',
    questions: [],
    currentIndex: 0,
    answersByQid: {},
    seenQuestionIds: [],
    manifesto: null,
    approvalToken: '',
    remixSeed: 0,
    wallEventSource: null,
  };

  const el = (id) => document.getElementById(id);

  const THEME_CAPTIONS = {
    alpine: '⛷️ Carving into a Happy 2027!',
    apres: '🏔️ Cozy Après-Ski Vibes for 2027!',
    island: '🏝️ Dreaming of a Sunny 2027 Island!',
    balloons: '🎈 Rising High into 2027!',
  };

  function applyTheme(theme) {
    const chosen = THEME_CAPTIONS[theme] ? theme : 'alpine';
    document.body.dataset.theme = chosen;
    document.querySelectorAll('.theme-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themeTarget === chosen);
    });
    const captionEl = el('scenic-caption');
    if (captionEl) {
      captionEl.textContent = THEME_CAPTIONS[chosen];
    }
    try {
      window.localStorage.setItem('resolutions_2027_theme', chosen);
    } catch (_) {
      // Ignore storage errors in private browsing
    }
  }

  document.querySelectorAll('.theme-pill').forEach((btn) => {
    btn.addEventListener('click', () => applyTheme(btn.dataset.themeTarget));
  });

  function switchTab(tab) {
    el('creator-view').classList.toggle('hidden', tab !== 'creator');
    el('wall-view').classList.toggle('hidden', tab !== 'wall');
    el('tab-creator').classList.toggle('active', tab === 'creator');
    el('tab-wall').classList.toggle('active', tab === 'wall');
    if (tab === 'wall') {
      el('join-url-label').textContent = window.location.origin;
      const isCorpHost = window.location.hostname.endsWith('.googlers.com');
      el('corp-sso-warning')?.classList.toggle('hidden', !isCorpHost);
      connectWallStream();
    }
  }

  function showStage(stage) {
    el('stage-checkin').classList.toggle('hidden', stage !== 'checkin');
    el('stage-quiz').classList.toggle('hidden', stage !== 'quiz');
    el('stage-manifesto').classList.toggle('hidden', stage !== 'manifesto');
  }

  el('tab-creator').addEventListener('click', () => switchTab('creator'));
  el('tab-wall').addEventListener('click', () => switchTab('wall'));

  el('fullscreen-btn').addEventListener('click', () => {
    if (!document.fullscreenElement) {
      void document.documentElement.requestFullscreen?.();
    } else {
      void document.exitFullscreen?.();
    }
  });

  function clearNameError() {
    el('name-error').classList.add('hidden');
    el('guest-name-input').classList.remove('input-error');
  }

  el('guest-name-input').addEventListener('input', clearNameError);
  el('guest-name-input').addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      void startQuiz();
    }
  });

  async function startQuiz() {
    const nameInput = el('guest-name-input');
    const guestName = nameInput.value.trim();
    if (!guestName) {
      el('name-error').classList.remove('hidden');
      nameInput.classList.add('input-error');
      nameInput.focus();
      return;
    }
    clearNameError();
    const res = await fetch('/api/quiz/start', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        guest_name: guestName,
        plus_one_name: '',
        guest_mode: 'SOLO_HOST',
        excluded_question_ids: state.seenQuestionIds,
      }),
    });
    if (!res.ok) {
      el('name-error').classList.remove('hidden');
      nameInput.classList.add('input-error');
      nameInput.focus();
      return;
    }
    const data = await res.json();
    state.sessionId = data.session_id;
    state.questions = data.questions;
    state.currentIndex = 0;
    state.answersByQid = {};
    state.remixSeed = 0;
    data.questions.forEach((q) => {
      if (!state.seenQuestionIds.includes(q.question_id)) {
        state.seenQuestionIds.push(q.question_id);
      }
    });
    if (state.seenQuestionIds.length > 20) {
      state.seenQuestionIds = state.seenQuestionIds.slice(-10);
    }
    renderQuestion();
    showStage('quiz');
  }

  function renderQuestion() {
    const q = state.questions[state.currentIndex];
    el('step-counter').textContent = `${state.currentIndex + 1} / ${state.questions.length}`;
    el('quiz-progress').value = Math.round(((state.currentIndex + 1) / state.questions.length) * 100);
    el('question-prompt').textContent = q.prompt;

    const container = el('options-container');
    container.replaceChildren();
    const selectedId = state.answersByQid[q.question_id] || '';
    q.options.forEach((opt) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'option-card' + (selectedId === opt.option_id ? ' selected' : '');
      card.textContent = `${opt.emoji_badge} ${opt.label}`;
      card.addEventListener('click', () => {
        state.answersByQid[q.question_id] = opt.option_id;
        renderQuestion();
      });
      container.appendChild(card);
    });

    const isLast = state.currentIndex === state.questions.length - 1;
    el('next-question-btn').disabled = !state.answersByQid[q.question_id];
    el('next-question-btn').textContent = isLast ? 'See My 2027 Plan ✨' : 'Next →';
  }

  el('swap-question-btn').addEventListener('click', async () => {
    const q = state.questions[state.currentIndex];
    const res = await fetch('/api/quiz/swap', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        dimension: q.dimension,
        excluded_question_ids: state.seenQuestionIds,
      }),
    });
    const data = await res.json();
    state.questions[state.currentIndex] = data.question;
    state.seenQuestionIds.push(data.question.question_id);
    renderQuestion();
  });

  el('prev-question-btn').addEventListener('click', () => {
    if (state.currentIndex > 0) {
      state.currentIndex -= 1;
      renderQuestion();
    } else {
      showStage('checkin');
    }
  });

  el('next-question-btn').addEventListener('click', async () => {
    if (state.currentIndex < state.questions.length - 1) {
      state.currentIndex += 1;
      renderQuestion();
      return;
    }
    await generateManifesto(0);
  });

  async function generateManifesto(seed) {
    const guestName = el('guest-name-input').value.trim();
    const answers = state.questions.map((q) => ({
      question_id: q.question_id,
      selected_option_id: state.answersByQid[q.question_id],
      custom_note: '',
    }));
    const res = await fetch('/api/manifesto/generate', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        session_id: state.sessionId,
        guest_name: guestName,
        plus_one_name: '',
        guest_mode: 'SOLO_HOST',
        answers,
        remix_seed: seed,
      }),
    });
    const data = await res.json();
    state.manifesto = data.manifesto;
    state.approvalToken = data.hitl_publish_approval_token;
    state.remixSeed = seed;
    renderManifesto(data.manifesto);
    showStage('manifesto');
  }

  function renderManifesto(m) {
    el('manifesto-guest').textContent = m.guest_header;
    el('manifesto-persona').textContent = m.persona_title;
    el('manifesto-motto').textContent = `“${m.headline_motto}”`;

    const resEl = el('resolutions-container');
    resEl.replaceChildren();
    m.resolutions.forEach((r, idx) => {
      const row = document.createElement('div');
      row.className = 'res-row';
      const title = document.createElement('strong');
      title.textContent = `${idx + 1}. ${r.title}`;
      const story = document.createElement('p');
      story.textContent = r.personalized_story.replace(/^Made for [^:]+:\s*|^For [^:]+:\s*/, '');
      row.append(title, story);
      resEl.appendChild(row);
    });

    el('anti-title').textContent = m.anti_resolution_title;
    el('toast-body').textContent = `“${m.celebration_toast}”`;
    el('status-note').classList.add('hidden');
  }

  el('publish-wall-btn').addEventListener('click', async () => {
    const preflight = await fetch('/api/wall/publish', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        session_id: state.sessionId,
        manifesto_id: state.manifesto.manifesto_id,
        human_confirmed: false,
      }),
    });
    const gate = await preflight.json();
    if (gate.status === 'requires_human_confirmation') {
      state.approvalToken = gate.approval_token;
      el('hitl-prompt-text').textContent = gate.confirmation_prompt;
      el('hitl-dialog').showModal();
    }
  });

  el('hitl-cancel-btn').addEventListener('click', () => el('hitl-dialog').close());

  el('hitl-confirm-btn').addEventListener('click', async () => {
    el('hitl-dialog').close();
    const res = await fetch('/api/wall/publish', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({
        session_id: state.sessionId,
        manifesto_id: state.manifesto.manifesto_id,
        human_confirmed: true,
        approval_token: state.approvalToken,
      }),
    });
    const out = await res.json();
    if (out.status === 'published') {
      const note = el('status-note');
      note.textContent = 'Live on the Big Screen! 🎉';
      note.classList.remove('hidden');
    }
  });

  el('remix-btn').addEventListener('click', () => void generateManifesto(state.remixSeed + 1));

  el('next-guest-btn').addEventListener('click', () => {
    el('guest-name-input').value = '';
    clearNameError();
    showStage('checkin');
  });

  function renderWallData(data) {
    el('wall-stats').textContent = `${data.total_published_count} Players`;

    const spotlight = el('spotlight-container');
    spotlight.replaceChildren();
    const items = data.recent_manifestos || [];
    if (items.length > 0) {
      const latest = items[0];
      const spotCard = document.createElement('div');
      spotCard.className = 'spotlight-card';

      const tag = document.createElement('span');
      tag.className = 'badge-orange';
      tag.textContent = '✨ JUST LANDED';

      const nameEl = document.createElement('div');
      nameEl.className = 'spotlight-name';
      nameEl.textContent = latest.guest_header;

      const personaEl = document.createElement('div');
      personaEl.className = 'spotlight-persona';
      personaEl.textContent = `${latest.persona_title} — “${latest.headline_motto}”`;

      const pills = document.createElement('div');
      pills.className = 'spotlight-pills';
      (latest.resolutions || []).forEach((r, idx) => {
        const pill = document.createElement('span');
        pill.className = idx === 0 ? 'badge-blue' : idx === 1 ? 'badge-green' : 'badge-orange';
        pill.textContent = r.title;
        pills.appendChild(pill);
      });

      spotCard.append(tag, nameEl, personaEl, pills);
      spotlight.appendChild(spotCard);
    }

    const grid = el('wall-grid');
    grid.replaceChildren();
    items.slice(1, 9).forEach((item) => {
      const card = document.createElement('article');
      card.className = 'wall-mini-card';
      const persona = document.createElement('span');
      persona.className = 'badge-blue';
      persona.textContent = item.persona_title;
      const h3 = document.createElement('h3');
      h3.textContent = item.guest_header;
      const motto = document.createElement('p');
      motto.textContent = `“${item.headline_motto}”`;
      card.append(persona, h3, motto);
      grid.appendChild(card);
    });
  }

  function connectWallStream() {
    const appUrl = window.location.origin;
    const qrSrc = `/api/qr.svg?url=${encodeURIComponent(appUrl)}`;
    const qrImg = el('join-qr-img');
    const zoomQrImg = el('zoom-qr-img');
    const zoomUrlLabel = el('zoom-url-label');
    if (qrImg && qrImg.getAttribute('src') !== qrSrc) {
      qrImg.src = qrSrc;
    }
    if (zoomQrImg && zoomQrImg.getAttribute('src') !== qrSrc) {
      zoomQrImg.src = qrSrc;
    }
    if (zoomUrlLabel) {
      zoomUrlLabel.textContent = appUrl;
    }
    if (state.wallEventSource) {
      return;
    }
    const source = new EventSource('/api/wall/stream');
    source.onmessage = (event) => {
      try {
        renderWallData(JSON.parse(event.data));
      } catch (_) {
        // Ignore keepalive frames
      }
    };
    state.wallEventSource = source;
  }

  el('qr-zoom-trigger')?.addEventListener('click', () => {
    el('qr-zoom-dialog')?.showModal?.();
  });

  el('qr-zoom-close-btn')?.addEventListener('click', () => {
    el('qr-zoom-dialog')?.close();
  });

  el('qr-zoom-dialog')?.addEventListener('click', (ev) => {
    if (ev.target === el('qr-zoom-dialog')) {
      el('qr-zoom-dialog')?.close();
    }
  });

  el('deal-questions-btn').addEventListener('click', () => void startQuiz());

  const urlParams = new URLSearchParams(window.location.search);
  let savedTheme = 'alpine';
  try {
    savedTheme = window.localStorage.getItem('resolutions_2027_theme') || 'alpine';
  } catch (_) {
    savedTheme = 'alpine';
  }
  applyTheme(urlParams.get('theme') || savedTheme);

  if (
    urlParams.get('view') === 'projector' ||
    window.location.pathname === '/wall'
  ) {
    switchTab('wall');
  }
})();
