import { TOPICS, QUESTIONS } from './questions-data.js';

const STORAGE_KEY = 'gista_rk2_state_v1';
const THEME_KEY = 'gista_rk2_theme_v1';
const LANG_KEY = 'gista_rk2_lang_v1';

// === Persistent State ===
function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { masteredIds: [], mistakeIds: [], totalAnswered: 0, totalCorrect: 0, bestExam: null, examCount: 0 };
    const s = JSON.parse(raw);
    return {
      masteredIds: Array.isArray(s.masteredIds) ? s.masteredIds : [],
      mistakeIds: Array.isArray(s.mistakeIds) ? s.mistakeIds : [],
      totalAnswered: Number(s.totalAnswered) || 0,
      totalCorrect: Number(s.totalCorrect) || 0,
      bestExam: s.bestExam ?? null,
      examCount: Number(s.examCount) || 0
    };
  } catch {
    return { masteredIds: [], mistakeIds: [], totalAnswered: 0, totalCorrect: 0, bestExam: null, examCount: 0 };
  }
}

let state = loadState();
let uiLang = localStorage.getItem(LANG_KEY) === 'kz' ? 'kz' : 'ru';
let activeTab = 'overview';

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch {}
  renderOverview();
  updateMistakeBadge();
}

function recordResult(questionId, isCorrect, { isMistakeDrill = false } = {}) {
  state.totalAnswered += 1;
  if (isCorrect) {
    state.totalCorrect += 1;
    if (!state.masteredIds.includes(questionId)) state.masteredIds.push(questionId);
    if (isMistakeDrill) {
      state.mistakeIds = state.mistakeIds.filter(id => id !== questionId);
    }
  } else {
    if (!state.mistakeIds.includes(questionId)) state.mistakeIds.push(questionId);
  }
  saveState();
}

// === Helpers ===
function escapeHtml(str = '') {
  return String(str).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function formatBold(str = '') {
  return escapeHtml(str).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function normAnswer(a = '') {
  return a.toLowerCase().replace(/[^a-zа-яёәіңғүұқөһ0-9]+/gi, '').trim();
}

function getQ(item) {
  return uiLang === 'kz' ? item.q : (item.q_ru || item.q);
}

function getA(item) {
  return uiLang === 'kz' ? item.a : (item.a_ru || item.a);
}

function topicTitle(topicId) {
  const t = TOPICS.find(x => x.id === topicId);
  if (!t) return '';
  return uiLang === 'kz' ? t.kz : t.ru;
}

/**
 * Generates 5 realistic options (1 correct + 4 plausible distinct distractors)
 * in the active language (RU or KZ), preferring same-topic answers of comparable length.
 */
function buildOptions(question) {
  const correctText = getA(question);
  const correctNorm = normAnswer(correctText);
  const used = new Set([correctNorm]);
  const distractors = [];

  const sameTopic = QUESTIONS.filter(q => q.topicId === question.topicId && q.id !== question.id);
  const otherTopics = QUESTIONS.filter(q => q.topicId !== question.topicId);

  const pickFrom = pool => {
    const scored = shuffle(pool).sort(
      (x, y) => Math.abs(getA(x).length - correctText.length) - Math.abs(getA(y).length - correctText.length)
    );
    const candidates = shuffle(scored.slice(0, 14)).concat(scored.slice(14));
    for (const item of candidates) {
      if (distractors.length >= 4) break;
      const candText = getA(item);
      const n = normAnswer(candText);
      if (!n || used.has(n)) continue;
      if (n.length > 5 && (correctNorm.includes(n) || n.includes(correctNorm))) continue;
      used.add(n);
      distractors.push(candText);
    }
  };

  pickFrom(sameTopic);
  if (distractors.length < 4) pickFrom(otherTopics);

  return shuffle([
    { text: correctText, isCorrect: true },
    ...distractors.map(t => ({ text: t, isCorrect: false }))
  ]);
}

function gradeLetter(score100) {
  if (score100 >= 95) return 'A (отлично)';
  if (score100 >= 90) return 'A− (отлично)';
  if (score100 >= 85) return 'B+ (хорошо)';
  if (score100 >= 80) return 'B (хорошо)';
  if (score100 >= 75) return 'B− (хорошо)';
  if (score100 >= 70) return 'C+ (удовлетв.)';
  if (score100 >= 65) return 'C (удовлетв.)';
  if (score100 >= 60) return 'C− (удовлетв.)';
  if (score100 >= 50) return 'D (пороговый)';
  return 'F (пересдача)';
}

// === AI Explanation ===
async function fetchExplanation(q, chosenText, targetEl, btn) {
  btn.disabled = true;
  btn.textContent = '🤖 ИИ объясняет...';
  targetEl.classList.remove('hidden');
  targetEl.textContent = 'Загружаю гистологический разбор...';
  try {
    const res = await fetch('/api/explain', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question: getQ(q),
        correctAnswer: getA(q),
        chosenAnswer: chosenText || '',
        lang: uiLang
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Ошибка сервера');
    targetEl.innerHTML = formatBold(data.explanation);
  } catch (err) {
    targetEl.textContent = `Не удалось получить объяснение: ${err.message}`;
  } finally {
    btn.disabled = false;
    btn.textContent = '🤖 Объяснить с ИИ';
  }
}

// === Navigation & Header Controls ===
function updateMistakeBadge() {
  const badge = document.getElementById('nav-mistakes-badge');
  if (!badge) return;
  const n = state.mistakeIds.length;
  badge.textContent = String(n);
  badge.classList.toggle('hidden', n === 0);
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `panel-${tab}`));
  if (tab === 'overview') renderOverview();
  if (tab === 'quiz') renderQuizTab();
  if (tab === 'exam') renderExamTab();
  if (tab === 'cards') renderCardsTab();
  if (tab === 'mistakes') renderMistakesTab();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function initHeader() {
  // Theme
  const savedTheme = localStorage.getItem(THEME_KEY) || 'light';
  document.documentElement.dataset.theme = savedTheme;
  const tBtn = document.getElementById('theme-toggle');
  tBtn.textContent = savedTheme === 'dark' ? '☀️' : '🌙';
  tBtn.addEventListener('click', () => {
    const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem(THEME_KEY, next);
    tBtn.textContent = next === 'dark' ? '☀️' : '🌙';
  });

  // Lang (RU / KZ) — re-renders current view cleanly in selected language
  const syncLang = () => {
    document.querySelectorAll('.lang-btn').forEach(b => b.classList.toggle('active', b.dataset.lang === uiLang));
  };
  syncLang();
  document.querySelectorAll('.lang-btn').forEach(b => {
    b.addEventListener('click', () => {
      if (uiLang === b.dataset.lang) return;
      uiLang = b.dataset.lang;
      localStorage.setItem(LANG_KEY, uiLang);
      syncLang();
      if (quizQueue.length && !quizAnswered) quizOptions = buildOptions(quizQueue[quizIdx]);
      if (mistakeDrillActive && mistakeQueue.length && !mistakeAnswered) mistakeOptions = buildOptions(mistakeQueue[mistakeIdx]);
      switchTab(activeTab);
    });
  });

  // Nav
  document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.getElementById('brand-home').addEventListener('click', () => switchTab('overview'));
  document.getElementById('hero-start-quiz').addEventListener('click', () => { startQuiz('all'); switchTab('quiz'); });
  document.getElementById('hero-start-exam').addEventListener('click', () => { startNewExam(); switchTab('exam'); });
  document.getElementById('btn-open-mistakes').addEventListener('click', () => switchTab('mistakes'));
  document.getElementById('btn-all-139').addEventListener('click', () => { startQuiz('all'); switchTab('quiz'); });
  document.getElementById('quick-quiz').addEventListener('click', () => { startQuiz('all'); switchTab('quiz'); });
  document.getElementById('quick-exam').addEventListener('click', () => { startNewExam(); switchTab('exam'); });
  document.getElementById('quick-cards').addEventListener('click', () => { cardsMode = 'flashcards'; switchTab('cards'); });
  document.getElementById('quick-base').addEventListener('click', () => { cardsMode = 'base'; switchTab('cards'); });
}

// === TAB 1: OVERVIEW ===
function renderOverview() {
  const m = state.masteredIds.length;
  document.getElementById('stat-mastered').textContent = String(m);
  document.getElementById('bar-mastered').style.width = `${Math.round((m / QUESTIONS.length) * 100)}%`;

  const accEl = document.getElementById('stat-accuracy');
  const ansEl = document.getElementById('stat-answers');
  if (state.totalAnswered === 0) {
    accEl.textContent = '—';
    ansEl.textContent = '0 ответов';
  } else {
    accEl.textContent = `${Math.round((state.totalCorrect / state.totalAnswered) * 100)}%`;
    ansEl.textContent = `${state.totalAnswered} ответов`;
  }

  document.getElementById('stat-mistakes').textContent = String(state.mistakeIds.length);
  document.getElementById('stat-best-exam').textContent = state.bestExam !== null ? `${state.bestExam}/100` : '—';
  document.getElementById('stat-exam-count').textContent = `${state.examCount} попыток`;

  const listEl = document.getElementById('overview-topics');
  listEl.innerHTML = TOPICS.map(t => {
    const qs = QUESTIONS.filter(q => q.topicId === t.id);
    const done = qs.filter(q => state.masteredIds.includes(q.id)).length;
    const pct = Math.round((done / qs.length) * 100);
    const mainName = uiLang === 'kz' ? t.kz : t.ru;
    const subName = uiLang === 'kz' ? t.ru.replace(/^\d+\.\s*/, '') : t.kz.replace(/^\d+\.\s*/, '');
    return `
      <button class="topic-row" data-start-topic="${t.id}">
        <div class="topic-row-top">
          <div>
            <div class="topic-name">${escapeHtml(mainName)}</div>
            <div class="topic-sub">${escapeHtml(subName)}</div>
          </div>
          <div class="topic-count">${done}/${qs.length}</div>
        </div>
        <div class="stat-bar"><div class="stat-bar-fill" style="width:${pct}%"></div></div>
      </button>
    `;
  }).join('');

  listEl.querySelectorAll('[data-start-topic]').forEach(btn => {
    btn.addEventListener('click', () => {
      startQuiz(btn.dataset.startTopic);
      switchTab('quiz');
    });
  });
}

// === TAB 2: PRACTICE QUIZ ===
let quizTopic = 'all';
let quizQueue = [];
let quizIdx = 0;
let quizOptions = [];
let quizAnswered = false;
let quizStreak = 0;

function startQuiz(topicId = 'all') {
  quizTopic = topicId;
  const pool = topicId === 'all' ? QUESTIONS : QUESTIONS.filter(q => q.topicId === topicId);
  quizQueue = shuffle(pool);
  quizIdx = 0;
  quizAnswered = false;
  quizOptions = quizQueue.length ? buildOptions(quizQueue[0]) : [];
}

function renderQuizTab() {
  if (!quizQueue.length) startQuiz(quizTopic);

  const filtersEl = document.getElementById('quiz-topic-filters');
  const filterItems = [{ id: 'all', label: `Все (${QUESTIONS.length})` }, ...TOPICS.map(t => ({
    id: t.id,
    label: `${(uiLang === 'kz' ? t.kz : t.ru).replace(/^\d+\.\s*/, '')} (${QUESTIONS.filter(q => q.topicId === t.id).length})`
  }))];
  filtersEl.innerHTML = filterItems
    .map(f => `<button class="filter-pill ${f.id === quizTopic ? 'active' : ''}" data-qtopic="${f.id}">${escapeHtml(f.label)}</button>`)
    .join('');
  filtersEl.querySelectorAll('[data-qtopic]').forEach(b => {
    b.addEventListener('click', () => {
      startQuiz(b.dataset.qtopic);
      renderQuizTab();
    });
  });

  document.getElementById('quiz-streak').textContent = `🔥 Серия: ${quizStreak}`;
  renderQuizQuestion(document.getElementById('quiz-stage'), {
    queue: quizQueue,
    idx: quizIdx,
    options: quizOptions,
    answered: quizAnswered,
    isMistakeDrill: false,
    onSelect: (opt, btnList) => {
      if (quizAnswered) return;
      quizAnswered = true;
      quizStreak = opt.isCorrect ? quizStreak + 1 : 0;
      document.getElementById('quiz-streak').textContent = `🔥 Серия: ${quizStreak}`;
      recordResult(quizQueue[quizIdx].id, opt.isCorrect);
      revealOptions(btnList, quizOptions, opt);
    },
    onNext: () => {
      quizIdx += 1;
      if (quizIdx >= quizQueue.length) {
        startQuiz(quizTopic);
      } else {
        quizAnswered = false;
        quizOptions = buildOptions(quizQueue[quizIdx]);
      }
      renderQuizTab();
    }
  });
}

document.getElementById('btn-quiz-restart').addEventListener('click', () => {
  startQuiz(quizTopic);
  renderQuizTab();
});

function revealOptions(btnList, options, chosenOpt) {
  btnList.forEach((btn, i) => {
    btn.disabled = true;
    if (options[i].isCorrect) btn.classList.add('correct');
    else if (options[i] === chosenOpt) btn.classList.add('wrong');
  });
}

function renderQuizQuestion(container, { queue, idx, options, answered, isMistakeDrill, onSelect, onNext }) {
  if (!queue.length) {
    container.innerHTML = `<div class="card quiz-card"><p>Список вопросов пуст.</p></div>`;
    return;
  }
  const q = queue[idx];
  const letters = ['A', 'B', 'C', 'D', 'E'];
  container.innerHTML = `
    <div class="card quiz-card">
      <div class="quiz-meta">
        <span class="quiz-tag">${escapeHtml(topicTitle(q.topicId))} · №${q.origNum}</span>
        <span class="quiz-counter">Вопрос ${idx + 1} / ${queue.length}</span>
      </div>
      <h3 class="quiz-question">${escapeHtml(getQ(q))}</h3>
      <div class="options-list">
        ${options.map((o, i) => `
          <button type="button" class="option-btn" data-opt-idx="${i}">
            <span class="option-key">${letters[i]}</span>
            <span>${escapeHtml(o.text)}</span>
          </button>
        `).join('')}
      </div>
      <div class="quiz-footer">
        <button type="button" class="btn btn-ghost btn-sm" id="btn-ai-explain">🤖 Объяснить с ИИ (${uiLang.toUpperCase()})</button>
        <button type="button" class="btn btn-primary" id="btn-quiz-next">${idx + 1 < queue.length ? 'Следующий вопрос →' : 'Начать заново ↻'}</button>
      </div>
      <div class="ai-explain-box hidden" id="ai-explain-box"></div>
    </div>
  `;

  let chosenText = '';
  const btns = [...container.querySelectorAll('.option-btn')];
  btns.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      chosenText = options[i].text;
      onSelect(options[i], btns);
    });
  });

  container.querySelector('#btn-quiz-next').addEventListener('click', onNext);
  const expBtn = container.querySelector('#btn-ai-explain');
  const expBox = container.querySelector('#ai-explain-box');
  expBtn.addEventListener('click', () => fetchExplanation(q, chosenText, expBox, expBtn));
}

// Keyboard shortcuts 1-5 and Enter in Quiz tab
document.addEventListener('keydown', e => {
  if (activeTab !== 'quiz') return;
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA') return;
  if (['1', '2', '3', '4', '5'].includes(e.key)) {
    const idx = Number(e.key) - 1;
    const btn = document.querySelector(`#quiz-stage .option-btn[data-opt-idx="${idx}"]`);
    if (btn && !btn.disabled) btn.click();
  } else if (e.key === 'Enter' && quizAnswered) {
    document.querySelector('#quiz-stage #btn-quiz-next')?.click();
  }
});

// === TAB 3: TIMED MOCK EXAM (30 QUESTIONS) ===
let examState = null;
let examTimerHandle = null;

function startNewExam() {
  clearInterval(examTimerHandle);
  const chosen = [];
  for (const t of TOPICS) {
    const tqs = shuffle(QUESTIONS.filter(q => q.topicId === t.id)).slice(0, 6);
    chosen.push(...tqs);
  }
  const items = shuffle(chosen).map(q => ({
    q,
    options: buildOptions(q),
    selectedIdx: null
  }));

  examState = {
    items,
    idx: 0,
    finished: false,
    secondsLeft: 30 * 60
  };

  examTimerHandle = setInterval(() => {
    if (!examState || examState.finished) {
      clearInterval(examTimerHandle);
      return;
    }
    examState.secondsLeft -= 1;
    const tEl = document.getElementById('exam-timer');
    if (tEl) tEl.textContent = formatTimer(examState.secondsLeft);
    if (examState.secondsLeft <= 0) {
      finishExam();
    }
  }, 1000);
}

function formatTimer(sec) {
  const s = Math.max(0, sec);
  const m = String(Math.floor(s / 60)).padStart(2, '0');
  const r = String(s % 60).padStart(2, '0');
  return `${m}:${r}`;
}

function finishExam() {
  if (!examState || examState.finished) return;
  examState.finished = true;
  clearInterval(examTimerHandle);

  let correctCount = 0;
  for (const item of examState.items) {
    const ok = item.selectedIdx !== null && item.options[item.selectedIdx]?.isCorrect;
    if (ok) correctCount += 1;
    recordResult(item.q.id, ok);
  }
  const score100 = Math.round((correctCount / examState.items.length) * 100);
  state.examCount += 1;
  if (state.bestExam === null || score100 > state.bestExam) state.bestExam = score100;
  saveState();
  renderExamTab();
}

function renderExamTab() {
  const root = document.getElementById('exam-container');
  if (!examState) {
    root.innerHTML = `
      <div class="card quiz-card" style="text-align:center; padding:38px 24px;">
        <h2>Пробный РК 2 по гистологии</h2>
        <p style="color:var(--muted); max-width:520px; margin:10px auto 22px;">
          30 случайных вопросов (по 6 из каждой из 5 тем), 5 вариантов ответа и таймер на 30 минут.
          Все ошибки автоматически сохранятся в «Банк ошибок».
        </p>
        <button class="btn btn-primary" id="btn-launch-exam">⏱️ Начать пробный РК</button>
      </div>
    `;
    root.querySelector('#btn-launch-exam').addEventListener('click', () => {
      startNewExam();
      renderExamTab();
    });
    return;
  }

  if (examState.finished) {
    const total = examState.items.length;
    const correct = examState.items.filter(it => it.selectedIdx !== null && it.options[it.selectedIdx]?.isCorrect).length;
    const score100 = Math.round((correct / total) * 100);
    const wrongItems = examState.items.filter(it => it.selectedIdx === null || !it.options[it.selectedIdx]?.isCorrect);

    root.innerHTML = `
      <div class="card quiz-card">
        <div class="card-head-row">
          <div>
            <div class="quiz-tag">Результат пробного РК</div>
            <h2 style="margin-top:8px;">${score100} / 100 баллов · ${gradeLetter(score100)}</h2>
            <p style="color:var(--muted); margin:4px 0 0;">Правильных ответов: ${correct} из ${total}</p>
          </div>
          <button class="btn btn-primary" id="btn-exam-again">🔄 Пройти ещё раз</button>
        </div>

        <h3 style="margin:20px 0 12px;">Разбор ошибок (${wrongItems.length})</h3>
        ${wrongItems.length === 0
          ? `<p style="color:var(--green); font-weight:700;">Идеально! Ни одной ошибки!</p>`
          : `<div class="base-list">
              ${wrongItems.map(it => `
                <div class="base-item">
                  <div class="base-q">${escapeHtml(getQ(it.q))}</div>
                  <div style="font-size:13.5px; color:var(--crimson); margin-bottom:4px;">
                    Твой ответ: ${it.selectedIdx !== null ? escapeHtml(it.options[it.selectedIdx].text) : 'Нет ответа'}
                  </div>
                  <div class="base-a">Правильно: ${escapeHtml(getA(it.q))}</div>
                </div>
              `).join('')}
            </div>`
        }
      </div>
    `;
    root.querySelector('#btn-exam-again').addEventListener('click', () => {
      startNewExam();
      renderExamTab();
    });
    return;
  }

  const item = examState.items[examState.idx];
  const letters = ['A', 'B', 'C', 'D', 'E'];
  const answeredCount = examState.items.filter(i => i.selectedIdx !== null).length;

  root.innerHTML = `
    <div class="card quiz-card">
      <div class="exam-top-bar">
        <div class="quiz-tag">Пробный РК · Отвечено ${answeredCount} / ${examState.items.length}</div>
        <div class="timer-pill" id="exam-timer">⏱️ ${formatTimer(examState.secondsLeft)}</div>
        <button class="btn btn-secondary btn-sm" id="btn-finish-exam">Завершить РК</button>
      </div>

      <div class="exam-nav-grid">
        ${examState.items.map((it, i) => `
          <button type="button" class="exam-dot ${i === examState.idx ? 'current' : ''} ${it.selectedIdx !== null ? 'answered' : ''}" data-eidx="${i}">${i + 1}</button>
        `).join('')}
      </div>

      <div class="quiz-meta">
        <span class="quiz-tag">${escapeHtml(topicTitle(item.q.topicId))}</span>
        <span class="quiz-counter">Вопрос ${examState.idx + 1} / ${examState.items.length}</span>
      </div>
      <h3 class="quiz-question">${escapeHtml(getQ(item.q))}</h3>
      <div class="options-list">
        ${item.options.map((o, i) => `
          <button type="button" class="option-btn ${item.selectedIdx === i ? 'selected' : ''}" data-eopt="${i}">
            <span class="option-key">${letters[i]}</span>
            <span>${escapeHtml(o.text)}</span>
          </button>
        `).join('')}
      </div>
      <div class="quiz-footer">
        <button type="button" class="btn btn-secondary btn-sm" id="btn-exam-prev" ${examState.idx === 0 ? 'disabled' : ''}>← Назад</button>
        <button type="button" class="btn btn-primary" id="btn-exam-next">${examState.idx + 1 < examState.items.length ? 'Далее →' : 'Завершить и проверить'}</button>
      </div>
    </div>
  `;

  root.querySelectorAll('[data-eidx]').forEach(b => {
    b.addEventListener('click', () => { examState.idx = Number(b.dataset.eidx); renderExamTab(); });
  });
  root.querySelectorAll('[data-eopt]').forEach(b => {
    b.addEventListener('click', () => { item.selectedIdx = Number(b.dataset.eopt); renderExamTab(); });
  });
  root.querySelector('#btn-exam-prev').addEventListener('click', () => { examState.idx -= 1; renderExamTab(); });
  root.querySelector('#btn-exam-next').addEventListener('click', () => {
    if (examState.idx + 1 < examState.items.length) {
      examState.idx += 1;
      renderExamTab();
    } else {
      finishExam();
    }
  });
  root.querySelector('#btn-finish-exam').addEventListener('click', finishExam);
}

// === TAB 4: FLASHCARDS & BASE ===
let cardsMode = 'flashcards';
let cardsTopic = 'all';
let cardIdx = 0;
let cardFlipped = false;
let baseSearch = '';

function renderCardsTab() {
  document.getElementById('mode-flashcards').classList.toggle('active', cardsMode === 'flashcards');
  document.getElementById('mode-base').classList.toggle('active', cardsMode === 'base');
  document.getElementById('flashcards-view').classList.toggle('hidden', cardsMode !== 'flashcards');
  document.getElementById('base-view').classList.toggle('hidden', cardsMode !== 'base');

  const filtersEl = document.getElementById('cards-topic-filters');
  const filterItems = [{ id: 'all', label: `Все (${QUESTIONS.length})` }, ...TOPICS.map(t => ({
    id: t.id,
    label: (uiLang === 'kz' ? t.kz : t.ru).replace(/^\d+\.\s*/, '')
  }))];
  filtersEl.innerHTML = filterItems
    .map(f => `<button class="filter-pill ${f.id === cardsTopic ? 'active' : ''}" data-ctopic="${f.id}">${escapeHtml(f.label)}</button>`)
    .join('');
  filtersEl.querySelectorAll('[data-ctopic]').forEach(b => {
    b.addEventListener('click', () => {
      cardsTopic = b.dataset.ctopic;
      cardIdx = 0;
      cardFlipped = false;
      renderCardsTab();
    });
  });

  const pool = cardsTopic === 'all' ? QUESTIONS : QUESTIONS.filter(q => q.topicId === cardsTopic);

  if (cardsMode === 'flashcards') {
    const view = document.getElementById('flashcards-view');
    if (cardIdx >= pool.length) cardIdx = 0;
    const q = pool[cardIdx];
    view.innerHTML = `
      <div class="flashcard-wrap">
        <div class="quiz-meta">
          <span class="quiz-tag">${escapeHtml(topicTitle(q.topicId))} · №${q.origNum}</span>
          <span class="quiz-counter">Карточка ${cardIdx + 1} / ${pool.length}</span>
        </div>
        <div class="flashcard" id="flashcard-box">
          <div class="flashcard-side">${cardFlipped ? (uiLang === 'kz' ? 'Дұрыс жауап' : 'Правильный ответ') : (uiLang === 'kz' ? 'Сұрақ' : 'Вопрос')}</div>
          <div class="${cardFlipped ? 'flashcard-answer' : 'flashcard-text'}">${escapeHtml(cardFlipped ? getA(q) : getQ(q))}</div>
          <div class="flashcard-hint">Нажми на карточку, чтобы перевернуть</div>
        </div>
        <div class="flashcard-actions">
          <button class="btn btn-secondary" id="fc-prev">← Предыдущая</button>
          <button class="btn btn-primary" id="fc-flip">🔄 Перевернуть</button>
          <button class="btn btn-secondary" id="fc-next">Следующая →</button>
        </div>
      </div>
    `;
    const flip = () => { cardFlipped = !cardFlipped; renderCardsTab(); };
    view.querySelector('#flashcard-box').addEventListener('click', flip);
    view.querySelector('#fc-flip').addEventListener('click', flip);
    view.querySelector('#fc-prev').addEventListener('click', () => { cardIdx = (cardIdx - 1 + pool.length) % pool.length; cardFlipped = false; renderCardsTab(); });
    view.querySelector('#fc-next').addEventListener('click', () => { cardIdx = (cardIdx + 1) % pool.length; cardFlipped = false; renderCardsTab(); });
  } else {
    renderBaseList(pool);
  }
}

function renderBaseList(pool) {
  const qLower = baseSearch.toLowerCase();
  const filtered = qLower
    ? pool.filter(x =>
        getQ(x).toLowerCase().includes(qLower) ||
        getA(x).toLowerCase().includes(qLower) ||
        x.q.toLowerCase().includes(qLower) ||
        x.a.toLowerCase().includes(qLower)
      )
    : pool;
  const listEl = document.getElementById('base-list');
  listEl.innerHTML = filtered.map(x => `
    <div class="base-item">
      <div class="base-q">${x.origNum}. ${escapeHtml(getQ(x))}</div>
      <div class="base-a">✓ ${escapeHtml(getA(x))}</div>
    </div>
  `).join('') || `<div class="card"><p>Ничего не найдено по запросу «${escapeHtml(baseSearch)}».</p></div>`;
}

document.getElementById('mode-flashcards').addEventListener('click', () => { cardsMode = 'flashcards'; renderCardsTab(); });
document.getElementById('mode-base').addEventListener('click', () => { cardsMode = 'base'; renderCardsTab(); });
let baseSearchTimer = null;
document.getElementById('base-search').addEventListener('input', e => {
  baseSearch = e.target.value;
  clearTimeout(baseSearchTimer);
  baseSearchTimer = setTimeout(() => renderCardsTab(), 140);
});

// === TAB 5: MISTAKES BANK ===
let mistakeDrillActive = false;
let mistakeQueue = [];
let mistakeIdx = 0;
let mistakeOptions = [];
let mistakeAnswered = false;

function renderMistakesTab() {
  const stage = document.getElementById('mistakes-stage');
  const mistakeQs = QUESTIONS.filter(q => state.mistakeIds.includes(q.id));

  if (!mistakeQs.length) {
    mistakeDrillActive = false;
    stage.innerHTML = `
      <div class="card quiz-card" style="text-align:center; padding:36px 24px;">
        <h3>🎉 Банк ошибок пуст!</h3>
        <p style="color:var(--muted);">Как только ты ошибёшься в тесте или пробном РК, вопрос автоматически появится здесь для отработки.</p>
      </div>
    `;
    return;
  }

  if (mistakeDrillActive) {
    if (!mistakeQueue.length || mistakeIdx >= mistakeQueue.length) {
      mistakeDrillActive = false;
      renderMistakesTab();
      return;
    }
    renderQuizQuestion(stage, {
      queue: mistakeQueue,
      idx: mistakeIdx,
      options: mistakeOptions,
      answered: mistakeAnswered,
      isMistakeDrill: true,
      onSelect: (opt, btnList) => {
        if (mistakeAnswered) return;
        mistakeAnswered = true;
        recordResult(mistakeQueue[mistakeIdx].id, opt.isCorrect, { isMistakeDrill: true });
        revealOptions(btnList, mistakeOptions, opt);
      },
      onNext: () => {
        mistakeIdx += 1;
        mistakeAnswered = false;
        if (mistakeIdx < mistakeQueue.length) {
          mistakeOptions = buildOptions(mistakeQueue[mistakeIdx]);
        }
        renderMistakesTab();
      }
    });
    return;
  }

  stage.innerHTML = `
    <div class="base-list">
      ${mistakeQs.map(q => `
        <div class="base-item">
          <div class="base-q">${q.origNum}. ${escapeHtml(getQ(q))}</div>
          <div class="base-a">✓ ${escapeHtml(getA(q))}</div>
        </div>
      `).join('')}
    </div>
  `;
}

document.getElementById('btn-drill-mistakes').addEventListener('click', () => {
  const qs = QUESTIONS.filter(q => state.mistakeIds.includes(q.id));
  if (!qs.length) return;
  mistakeDrillActive = true;
  mistakeQueue = shuffle(qs);
  mistakeIdx = 0;
  mistakeAnswered = false;
  mistakeOptions = buildOptions(mistakeQueue[0]);
  renderMistakesTab();
});

document.getElementById('btn-clear-mistakes').addEventListener('click', () => {
  state.mistakeIds = [];
  mistakeDrillActive = false;
  saveState();
  renderMistakesTab();
});

// === Init ===
initHeader();
renderOverview();
updateMistakeBadge();
