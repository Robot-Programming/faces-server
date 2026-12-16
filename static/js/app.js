const BASE = window.APP_BASE || "";
const SESSION_ID_KEY = "session_id";
const QUEUE_KEY = "pending_labels";
const PROGRESS_KEY = "quiz_progress"; // { index, selections: { [bitmap_id]: [expression, ...] } }
const NONE_OPTION = "__none__";

let bitmaps = [];
let expressionsData = null;
let sessionId = null;
let currentIndex = 0;
let selectionsByBitmap = {};
const selectedChips = new Map();

function generateSessionId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return `sess-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getSessionId() {
  let id = localStorage.getItem(SESSION_ID_KEY);
  if (!id) {
    id = generateSessionId();
    localStorage.setItem(SESSION_ID_KEY, id);
  }
  return id;
}

function sessionKey(name) {
  return `${name}::${sessionId}`;
}

function renderSessionId() {
  document.getElementById("session-id").textContent = `Sessione: ${sessionId.slice(0, 8)}`;
}

function getQueue() {
  return JSON.parse(localStorage.getItem(sessionKey(QUEUE_KEY)) || "[]");
}

function setQueue(queue) {
  localStorage.setItem(sessionKey(QUEUE_KEY), JSON.stringify(queue));
  document.getElementById("pending-count").textContent = queue.length;
}

function enqueueLabel(entry) {
  const queue = getQueue();
  queue.push(entry);
  setQueue(queue);
}

async function trySync() {
  if (!navigator.onLine) return;
  let queue = getQueue();
  if (queue.length === 0) return;

  const remaining = [];
  for (const entry of queue) {
    try {
      const res = await fetch(`${BASE}/api/labels`, {
        method: entry.action === "removed" ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(entry),
      });
      if (!res.ok) remaining.push(entry);
    } catch (e) {
      remaining.push(entry);
    }
  }
  setQueue(remaining);
}

function getProgress() {
  const raw = localStorage.getItem(sessionKey(PROGRESS_KEY));
  if (!raw) return { index: 0, selections: {}, order: null };
  return JSON.parse(raw);
}

function saveProgress() {
  localStorage.setItem(
    sessionKey(PROGRESS_KEY),
    JSON.stringify({
      index: currentIndex,
      selections: selectionsByBitmap,
      order: bitmaps.map((b) => b.id),
    })
  );
}

function shuffle(array) {
  for (let i = array.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [array[i], array[j]] = [array[j], array[i]];
  }
  return array;
}

function renderExpressionList(data) {
  const list = document.getElementById("expression-list");
  list.innerHTML = "";
  selectedChips.clear();

  data.expression.forEach((name, i) => {
    const li = document.createElement("li");
    li.textContent = name;
    li.title = data.Description[i] || "";
    li.dataset.name = name;
    li.addEventListener("click", () => onExpressionClicked(name));
    list.appendChild(li);
    selectedChips.set(name, li);
  });

  const noneLi = document.createElement("li");
  noneLi.textContent = "Nessuna espressione";
  noneLi.className = "none-option";
  noneLi.dataset.name = NONE_OPTION;
  noneLi.addEventListener("click", () => onExpressionClicked(NONE_OPTION));
  list.appendChild(noneLi);
  selectedChips.set(NONE_OPTION, noneLi);
}

function currentBitmap() {
  return bitmaps[currentIndex];
}

function onExpressionClicked(name) {
  const bmp = currentBitmap();
  if (!bmp) return;

  const current = new Set(selectionsByBitmap[bmp.id] || []);
  const toSave = [];
  const toRemove = [];

  if (name === NONE_OPTION) {
    if (current.has(NONE_OPTION)) {
      current.delete(NONE_OPTION);
    } else {
      toRemove.push(...current);
      current.clear();
      current.add(NONE_OPTION);
    }
  } else {
    if (current.has(NONE_OPTION)) {
      current.delete(NONE_OPTION);
    }
    if (current.has(name)) {
      current.delete(name);
      toRemove.push(name);
    } else {
      current.add(name);
      toSave.push(name);
    }
  }

  selectionsByBitmap[bmp.id] = [...current];
  saveProgress();
  syncSelectionChange(bmp.id, toSave, toRemove);
  renderSelectionState();
}

function syncSelectionChange(bitmapId, toSave, toRemove) {
  for (const expression of toSave) {
    enqueueLabel({
      bitmap_id: bitmapId,
      expression,
      user_id: sessionId,
      client_time: new Date().toISOString(),
      action: "saved",
    });
  }
  for (const expression of toRemove) {
    enqueueLabel({
      bitmap_id: bitmapId,
      expression,
      user_id: sessionId,
      client_time: new Date().toISOString(),
      action: "removed",
    });
  }
  if (toSave.length || toRemove.length) trySync();
}

function renderSelectionState() {
  const bmp = currentBitmap();
  const current = new Set((bmp && selectionsByBitmap[bmp.id]) || []);

  selectedChips.forEach((li, name) => {
    li.classList.toggle("active", current.has(name));
  });

  document.getElementById("next-btn").disabled = current.size === 0;
}

function renderFace() {
  const bmp = currentBitmap();
  if (!bmp) return;

  document.getElementById("face-image").src = `${window.FACE_IMAGE_BASE}${bmp.id}`;
  document.getElementById("progress-label").textContent =
    `Faccia ${currentIndex + 1} di ${bitmaps.length}`;
  renderSelectionState();
}

function goNext() {
  const bmp = currentBitmap();
  const selections = selectionsByBitmap[bmp.id] || [];
  if (selections.length === 0) return;

  currentIndex += 1;
  saveProgress();

  if (currentIndex >= bitmaps.length) {
    showEndView();
  } else {
    renderFace();
  }
}

function showEndView() {
  document.getElementById("quiz-view").classList.add("hidden");
  document.getElementById("end-view").classList.remove("hidden");

  const totalLabels = Object.values(selectionsByBitmap)
    .flat()
    .filter((e) => e !== NONE_OPTION).length;
  document.getElementById("end-summary").textContent =
    `Hai etichettato ${bitmaps.length} facce con un totale di ${totalLabels} associazioni salvate.`;
}

function showQuizView() {
  document.getElementById("quiz-view").classList.remove("hidden");
  document.getElementById("end-view").classList.add("hidden");
}

function startNewSession() {
  if (!confirm("Iniziare una nuova sessione da capo?")) return;

  sessionId = generateSessionId();
  localStorage.setItem(SESSION_ID_KEY, sessionId);
  renderSessionId();

  currentIndex = 0;
  selectionsByBitmap = {};
  shuffle(bitmaps);
  saveProgress();
  setQueue(getQueue());

  renderExpressionList(expressionsData);
  showQuizView();
  renderFace();
}

async function init() {
  sessionId = getSessionId();
  renderSessionId();

  const [exprRes, bmpRes] = await Promise.all([
    fetch(`${BASE}/api/expressions`),
    fetch(`${BASE}/api/bitmaps`),
  ]);
  expressionsData = await exprRes.json();
  bitmaps = await bmpRes.json();

  const progress = getProgress();
  currentIndex = progress.index;
  selectionsByBitmap = progress.selections;

  if (progress.order && progress.order.length === bitmaps.length) {
    const byId = new Map(bitmaps.map((b) => [b.id, b]));
    bitmaps = progress.order.map((id) => byId.get(id)).filter(Boolean);
  } else {
    shuffle(bitmaps);
    saveProgress();
  }

  renderExpressionList(expressionsData);
  setQueue(getQueue());

  if (currentIndex >= bitmaps.length) {
    showEndView();
  } else {
    showQuizView();
    renderFace();
  }

  document.getElementById("next-btn").addEventListener("click", goNext);
  document.getElementById("new-session-btn").addEventListener("click", startNewSession);
  document.getElementById("restart-btn").addEventListener("click", startNewSession);
  document.getElementById("sync-btn").addEventListener("click", trySync);
  window.addEventListener("online", trySync);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(`${BASE}/service-worker.js`, { scope: `${BASE}/` }).catch(() => {});
  }

  trySync();
}

init();
