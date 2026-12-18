const BASE = window.APP_BASE || "";
const SESSION_ID_KEY = "session_id";
const QUEUE_KEY = "pending_labels";
const PROGRESS_KEY = "quiz_progress"; // { index, selections: { [bitmap_id]: expression|null } }
const CONSENT_KEY = "consent_given";
const NONE_OPTION = "__none__";
const OTHER_OPTION = "__other__";

// Tempo (ms) di attesa dopo la scelta di un'espressione prima di passare
// automaticamente alla faccia successiva. 0 = avanzamento immediato.
const AUTO_ADVANCE_DELAY_MS = 1000;

let bitmaps = [];
let expressionsData = null;
let sessionId = null;
let currentIndex = 0;
let selectionsByBitmap = {};
const selectedChips = new Map();
let autoAdvanceTimer = null;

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

  const otherLi = document.createElement("li");
  otherLi.className = "other-option";
  otherLi.dataset.name = OTHER_OPTION;

  const otherLabel = document.createElement("span");
  otherLabel.className = "other-label";
  otherLabel.textContent = "Altro";
  otherLi.appendChild(otherLabel);

  const otherInput = document.createElement("input");
  otherInput.type = "text";
  otherInput.className = "other-input hidden";
  otherInput.placeholder = "Scrivi un'espressione...";
  otherInput.maxLength = 60;
  otherLi.appendChild(otherInput);

  otherLi.addEventListener("click", () => onOtherLabelClicked());
  otherInput.addEventListener("click", (e) => e.stopPropagation());
  otherInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      onOtherConfirmed(otherInput.value);
    }
  });
  otherInput.addEventListener("blur", () => onOtherConfirmed(otherInput.value));

  list.appendChild(otherLi);
  selectedChips.set(OTHER_OPTION, otherLi);
}

function currentBitmap() {
  return bitmaps[currentIndex];
}

function isKnownExpression(value) {
  if (value === NONE_OPTION) return true;
  return Boolean(expressionsData && expressionsData.expression.includes(value));
}

function onExpressionClicked(name) {
  const bmp = currentBitmap();
  if (!bmp) return;

  // Una volta scelta un'espressione per questa faccia, la scelta è
  // definitiva: ulteriori click vengono ignorati.
  if (selectionsByBitmap[bmp.id]) return;

  selectionsByBitmap[bmp.id] = name;
  saveProgress();
  syncSelectionChange(bmp.id, name);
  renderSelectionState();
  scheduleAutoAdvance();
}

function onOtherLabelClicked() {
  const bmp = currentBitmap();
  if (!bmp) return;
  if (selectionsByBitmap[bmp.id]) return;

  const otherLi = selectedChips.get(OTHER_OPTION);
  if (otherLi.classList.contains("editing")) return;

  const label = otherLi.querySelector(".other-label");
  const input = otherLi.querySelector(".other-input");
  // L'input parte sempre vuoto: non si ripropone mai l'ultimo testo
  // digitato in una precedente apertura.
  input.value = "";
  label.classList.add("hidden");
  input.classList.remove("hidden");
  otherLi.classList.add("editing");
  input.focus();
}

function onOtherConfirmed(rawValue) {
  const otherLi = selectedChips.get(OTHER_OPTION);
  if (!otherLi.classList.contains("editing")) return;

  const value = rawValue.trim();
  if (!value) {
    // Nessun testo inserito: torna allo stato "Altro" senza selezionare.
    otherLi.classList.remove("editing");
    otherLi.querySelector(".other-label").classList.remove("hidden");
    otherLi.querySelector(".other-input").classList.add("hidden");
    return;
  }
  onExpressionClicked(value);
}

function syncSelectionChange(bitmapId, expression) {
  enqueueLabel({
    bitmap_id: bitmapId,
    expression,
    user_id: sessionId,
    client_time: new Date().toISOString(),
    action: "saved",
  });
  trySync();
}

function renderSelectionState() {
  const bmp = currentBitmap();
  const chosen = bmp && selectionsByBitmap[bmp.id];
  const chosenIsOther = Boolean(chosen) && !isKnownExpression(chosen);

  selectedChips.forEach((li, name) => {
    const isThisChip = name === OTHER_OPTION ? chosenIsOther : name === chosen;
    li.classList.toggle("active", isThisChip);
    li.classList.toggle("locked", Boolean(chosen));
  });

  const otherLi = selectedChips.get(OTHER_OPTION);
  const otherLabel = otherLi.querySelector(".other-label");
  const otherInput = otherLi.querySelector(".other-input");
  if (chosenIsOther) {
    otherLabel.textContent = chosen;
    otherLabel.classList.remove("hidden");
    otherInput.classList.add("hidden");
    otherLi.classList.remove("editing");
  } else if (!chosen) {
    otherLabel.textContent = "Altro";
  }

  document.getElementById("next-btn").disabled = !chosen;
}

function scheduleAutoAdvance() {
  clearAutoAdvance();
  if (AUTO_ADVANCE_DELAY_MS <= 0) {
    goNext();
    return;
  }
  autoAdvanceTimer = setTimeout(goNext, AUTO_ADVANCE_DELAY_MS);
  startNextButtonFill(AUTO_ADVANCE_DELAY_MS);
}

function clearAutoAdvance() {
  if (autoAdvanceTimer) {
    clearTimeout(autoAdvanceTimer);
    autoAdvanceTimer = null;
  }
  stopNextButtonFill();
}

function startNextButtonFill(durationMs) {
  const btn = document.getElementById("next-btn");
  btn.classList.remove("filling");
  btn.style.setProperty("--fill-duration", "0s");
  // Forza un reflow così il browser applica lo stato "azzerato" prima di
  // far ripartire la transizione, altrimenti il riempimento non si vede.
  void btn.offsetWidth;
  btn.style.setProperty("--fill-duration", `${durationMs}ms`);
  btn.classList.add("filling");
}

function stopNextButtonFill() {
  const btn = document.getElementById("next-btn");
  btn.classList.remove("filling");
}

function renderFace() {
  const bmp = currentBitmap();
  if (!bmp) return;

  clearAutoAdvance();
  document.getElementById("face-image").src = `${window.FACE_IMAGE_BASE}${bmp.id}`;
  document.getElementById("progress-label").textContent =
    `Faccia ${currentIndex + 1} di ${bitmaps.length}`;
  renderSelectionState();

  // Se la faccia era già stata etichettata (es. dopo un reload), riparte
  // comunque il countdown verso la successiva.
  if (selectionsByBitmap[bmp.id]) {
    scheduleAutoAdvance();
  }
}

function goNext() {
  const bmp = currentBitmap();
  if (!selectionsByBitmap[bmp.id]) return;

  clearAutoAdvance();
  currentIndex += 1;
  saveProgress();

  if (currentIndex >= bitmaps.length) {
    showEndView();
  } else {
    renderFace();
  }
}

function showEndView() {
  clearAutoAdvance();
  document.getElementById("quiz-view").classList.add("hidden");
  document.getElementById("end-view").classList.remove("hidden");

  const totalLabels = Object.values(selectionsByBitmap).filter(
    (e) => e && e !== NONE_OPTION
  ).length;
  document.getElementById("end-summary").textContent =
    `Hai etichettato ${bitmaps.length} facce con un totale di ${totalLabels} associazioni salvate.`;
}

function showQuizView() {
  document.getElementById("quiz-view").classList.remove("hidden");
  document.getElementById("end-view").classList.add("hidden");
}

function hasConsent() {
  return localStorage.getItem(sessionKey(CONSENT_KEY)) === "yes";
}

function showConsentView() {
  document.getElementById("app-body").classList.add("hidden");
  document.getElementById("decline-view").classList.add("hidden");
  document.getElementById("consent-view").classList.remove("hidden");
}

function showDeclineView() {
  document.getElementById("app-body").classList.add("hidden");
  document.getElementById("consent-view").classList.add("hidden");
  document.getElementById("decline-view").classList.remove("hidden");
}

function showAppBody() {
  document.getElementById("consent-view").classList.add("hidden");
  document.getElementById("decline-view").classList.add("hidden");
  document.getElementById("app-body").classList.remove("hidden");
}

function onConsentAccepted() {
  localStorage.setItem(sessionKey(CONSENT_KEY), "yes");
  showAppBody();
}

function onConsentDeclined() {
  localStorage.setItem(sessionKey(CONSENT_KEY), "no");
  showDeclineView();
}

function startNewSession() {
  if (!confirm("Iniziare una nuova sessione da capo?")) return;

  clearAutoAdvance();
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
  showConsentView();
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
  document.getElementById("consent-accept-btn").addEventListener("click", onConsentAccepted);
  document.getElementById("consent-decline-btn").addEventListener("click", onConsentDeclined);
  window.addEventListener("online", trySync);

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register(`${BASE}/service-worker.js`, { scope: `${BASE}/` }).catch(() => {});
  }

  trySync();

  if (hasConsent()) {
    showAppBody();
  } else {
    showConsentView();
  }
}

init();
