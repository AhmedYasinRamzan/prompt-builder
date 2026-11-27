// ===== CONFIG =====
// Production webhook URL of the "Prompt Builder" n8n workflow.
const WEBHOOK_URL = 'https://n8n-training.365250.xyz/webhook/prompt-builder';
const TIMEOUT_MS = 90000;

const TARGETS = {
  chatgpt:    { name: 'ChatGPT',    url: p => `https://chatgpt.com/?q=${encodeURIComponent(p)}`,               prefill: true },
  claude:     { name: 'Claude',     url: p => `https://claude.ai/new?q=${encodeURIComponent(p)}`,              prefill: true },
  perplexity: { name: 'Perplexity', url: p => `https://www.perplexity.ai/search?q=${encodeURIComponent(p)}`,   prefill: true },
  gemini:     { name: 'Gemini',     url: () => 'https://gemini.google.com/app',                                prefill: false },
  other:      { name: 'your AI',    url: null,                                                                 prefill: false },
};
const MAX_URL_PROMPT = 6000; // longer prompts are copied instead of put in the URL

// ===== STATE =====
const state = { target: 'chatgpt', request: '', audience: '', tone: '', questions: [] };

// ===== HELPERS =====
const $ = id => document.getElementById(id);
const sections = { 1: $('step-form'), 2: $('step-clarify'), 3: $('step-result') };

function showStep(n) {
  Object.entries(sections).forEach(([k, el]) => (el.hidden = Number(k) !== n));
  document.querySelectorAll('.steps li').forEach(li => {
    const s = Number(li.dataset.step);
    li.classList.toggle('active', s === n);
    li.classList.toggle('done', s < n);
  });
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

let toastTimer;
function toast(msg, isError = false) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.toggle('err', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), isError ? 5000 : 2500);
}

function setLoading(on) {
  $('loading').hidden = !on;
  document.querySelectorAll('button').forEach(b => (b.disabled = on));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = $('prompt');
    ta.focus(); ta.select();
    try { return document.execCommand('copy'); } catch { return false; }
  }
}

// ===== API =====
async function callBuilder(extra) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  setLoading(true);
  try {
    const res = await fetch(WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        request: state.request,
        target: state.target,
        audience: state.audience,
        tone: state.tone,
        ...extra,
      }),
      signal: ctrl.signal,
    });
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON */ }
    if (!res.ok || !data || data.status === 'error') {
      throw new Error(data?.message || `Something went wrong (code ${res.status}). Please try again.`);
    }
    return data;
  } catch (err) {
    const msg = err.name === 'AbortError'
      ? 'This is taking too long. Please try again.'
      : err.message === 'Failed to fetch'
        ? 'Cannot reach the server. Check your internet and try again.'
        : err.message;
    toast(msg, true);
    return null;
  } finally {
    clearTimeout(timer);
    setLoading(false);
  }
}

function handleResponse(data) {
  if (!data) return;
  if (data.status === 'needs_info') return renderQuestions(data.questions);
  if (data.status === 'ready') return renderResult(data);
  toast('Unexpected response. Please try again.', true);
}

// ===== STEP 1 =====
$('targets').addEventListener('click', e => {
  const chip = e.target.closest('.chip');
  if (!chip) return;
  document.querySelectorAll('#targets .chip').forEach(c => {
    const on = c === chip;
    c.classList.toggle('selected', on);
    c.setAttribute('aria-checked', String(on));
  });
  state.target = chip.dataset.target;
});

$('form').addEventListener('submit', async e => {
  e.preventDefault();
  const request = $('request').value.trim();
  $('request-error').hidden = request.length >= 3;
  if (request.length < 3) return $('request').focus();
  Object.assign(state, { request, audience: $('audience').value.trim(), tone: $('tone').value });
  handleResponse(await callBuilder({ round: 0 }));
});

// ===== STEP 2 =====
function renderQuestions(questions) {
  state.questions = questions;
  const box = $('questions');
  box.innerHTML = '';
  questions.forEach((q, i) => {
    const wrap = document.createElement('div');
    wrap.className = 'question';
    const title = document.createElement('div');
    title.className = 'q';
    title.textContent = q.q;
    const chips = document.createElement('div');
    chips.className = 'chips';
    const input = document.createElement('input');
    input.placeholder = 'Or type your own answer';
    input.id = `answer-${i}`;
    (q.options || []).forEach(opt => {
      const c = document.createElement('button');
      c.type = 'button';
      c.className = 'chip';
      c.textContent = opt;
      c.addEventListener('click', () => {
        const on = !c.classList.contains('selected');
        chips.querySelectorAll('.chip').forEach(x => x.classList.remove('selected'));
        c.classList.toggle('selected', on);
        input.value = on ? opt : '';
      });
      chips.appendChild(c);
    });
    input.addEventListener('input', () => chips.querySelectorAll('.chip').forEach(x =>
      x.classList.toggle('selected', x.textContent === input.value)));
    wrap.append(title, chips, input);
    box.appendChild(wrap);
  });
  showStep(2);
}

$('answer-btn').addEventListener('click', async () => {
  const answers = state.questions
    .map((q, i) => ({ q: q.q, a: $(`answer-${i}`).value.trim() }))
    .filter(a => a.a);
  handleResponse(await callBuilder({ round: 1, answers, skip_questions: answers.length === 0 }));
});

$('skip-btn').addEventListener('click', async () => {
  handleResponse(await callBuilder({ round: 1, answers: [], skip_questions: true }));
});

// ===== STEP 3 =====
function renderResult(data) {
  const t = TARGETS[state.target] || TARGETS.other;
  $('prompt').value = data.prompt;
  $('summary').textContent = data.summary || '';
  $('target-badge').textContent = t.name === 'your AI' ? 'Any AI' : t.name;
  const open = $('open-btn');
  open.hidden = !t.url;
  open.textContent = `Open in ${t.name} ↗`;
  showStep(3);
}

$('copy-btn').addEventListener('click', async () => {
  toast((await copyText($('prompt').value)) ? 'Copied! Paste it into your AI.' : 'Copy failed. Select the text and copy it manually.', false);
});

$('open-btn').addEventListener('click', async () => {
  const t = TARGETS[state.target];
  const prompt = $('prompt').value;
  const copied = await copyText(prompt);
  const usePrefill = t.prefill && prompt.length <= MAX_URL_PROMPT;
  window.open(usePrefill ? t.url(prompt) : t.url(prompt), '_blank', 'noopener');
  if (!usePrefill) toast(copied ? `Copied! Paste it into ${t.name} (Ctrl+V).` : 'Copy the prompt and paste it there.');
  else toast('Opened, and a copy is in your clipboard too.');
});

$('restart-btn').addEventListener('click', () => {
  $('form').reset();
  state.request = state.audience = state.tone = '';
  showStep(1);
  $('request').focus();
});
