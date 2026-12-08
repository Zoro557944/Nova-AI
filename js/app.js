// Interface de Nova : conversations, rendu des messages, réglages, mémoire, voix.

import { marked, DOMPurify } from "./vendor/libs.js";
import * as store from "./store.js";
import { MODELS, sendMessage, explainError, testApiKey } from "./nova.js";
import { sendMessageFree, explainFreeError, loadPuter } from "./free.js";

const isFree = () => !state.settings.apiKey;

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (html != null) n.innerHTML = html;
  return n;
};
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

marked.setOptions({ gfm: true, breaks: true });

const state = {
  settings: store.getSettings(),
  conv: null, // conversation affichée
  busy: false,
  abort: null,
};

// Centres d'intérêt proposés sur l'écran d'accueil (d = petite description, q = message envoyé au clic)
const SUGGESTIONS = [
  { t: "🎮 Jeux vidéo", d: "Astuces, secrets, objets rares, nouveautés", q: "J'aime les jeux vidéo ! Retiens-le et propose-moi des sujets dont on pourrait parler." },
  { t: "🔭 Science", d: "Espace, corps humain, inventions, nature", q: "J'aime la science ! Retiens-le et propose-moi des sujets dont on pourrait parler." },
  { t: "🏛️ Histoire", d: "Grands personnages, époques, batailles", q: "J'aime l'histoire ! Retiens-le et propose-moi des sujets dont on pourrait parler." },
  { t: "🚗 Voitures", d: "Modèles, records, mécanique", q: "J'aime les voitures ! Retiens-le et propose-moi des sujets dont on pourrait parler." },
  { t: "⚽ Sport", d: "Football, athlètes, compétitions", q: "J'aime le sport ! Retiens-le et propose-moi des sujets dont on pourrait parler." },
  { t: "🎬 Films & séries", d: "Recommandations, anecdotes, sorties", q: "J'aime les films et les séries ! Retiens-le et propose-moi des sujets dont on pourrait parler." },
];

/* ================= Markdown ================= */

function renderMarkdown(target, text) {
  target.innerHTML = DOMPurify.sanitize(marked.parse(text || ""));
  target.querySelectorAll("a[href]").forEach((a) => {
    a.target = "_blank";
    a.rel = "noopener noreferrer";
  });
  target.querySelectorAll("img").forEach((img) => {
    if (!/^https:\/\//i.test(img.getAttribute("src") || "")) return img.remove();
    img.loading = "lazy";
    img.decoding = "async";
    // Si l'image est dans un lien, on garde le lien pour la légende mais le clic ouvre la visionneuse.
    const anchor = img.closest("a");
    const fig = el("figure", "md-figure");
    (anchor || img).replaceWith(fig);
    fig.appendChild(img);
    const caption = img.alt || img.title;
    if (caption) {
      const fc = el("figcaption");
      fc.textContent = caption;
      fig.appendChild(fc);
    }
    img.onerror = () => fig.classList.add("broken");
    img.onclick = () => openLightbox(img.src, caption, anchor?.href);
  });
  target.querySelectorAll("pre").forEach((pre) => {
    const b = el("button", "copy-code", "Copier");
    b.type = "button";
    b.onclick = () => copy(pre.querySelector("code")?.innerText || pre.innerText, b);
    pre.appendChild(b);
  });
}

function openLightbox(src, caption, link) {
  const box = $("#lightbox");
  const img = box.querySelector("img");
  img.src = src;
  img.alt = caption || "";
  box.querySelector(".lb-caption").textContent = caption || "";
  const a = box.querySelector(".lb-open");
  a.href = link || src;
  box.showModal();
}

function copy(text, btn) {
  navigator.clipboard?.writeText(text).then(() => {
    if (btn) {
      const old = btn.textContent;
      btn.textContent = "Copié ✓";
      setTimeout(() => (btn.textContent = old), 1400);
    } else toast("Copié ✓");
  });
}

function toast(msg) {
  const t = $("#toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.remove("show"), 2200);
}

/* ================= Défilement ================= */

const chat = $("#chat");
let stickToBottom = true;
chat.addEventListener("scroll", () => {
  stickToBottom = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 120;
});
function scrollDown(force = false) {
  if (force || stickToBottom) chat.scrollTop = chat.scrollHeight;
}

/* ================= Vues des messages ================= */

function userView(text) {
  const row = el("div", "msg user");
  const bubble = el("div", "bubble");
  bubble.textContent = text;
  row.appendChild(bubble);
  return row;
}

function sourcesView(container, sources) {
  container.innerHTML = "";
  if (!sources?.length) return;
  container.appendChild(el("div", "sources-label", "Sources"));
  const max = 8;
  sources.slice(0, max).forEach((s) => {
    let host = "";
    try { host = new URL(s.url).hostname.replace(/^www\./, ""); } catch { /* lien invalide */ }
    const a = el("a", "source");
    a.href = s.url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.title = s.title;
    a.innerHTML = `<img alt="" loading="lazy" src="https://www.google.com/s2/favicons?sz=32&domain=${encodeURIComponent(host)}"><span>${esc(s.title || host)}</span>`;
    container.appendChild(a);
  });
  if (sources.length > max) {
    const more = el("button", "source more", `+${sources.length - max}`);
    more.type = "button";
    more.onclick = () => {
      container.innerHTML = "";
      sourcesView.all = true;
      container.appendChild(el("div", "sources-label", "Sources"));
      sources.forEach((s) => {
        const a = el("a", "source", `<span>${esc(s.title || s.url)}</span>`);
        a.href = s.url; a.target = "_blank"; a.rel = "noopener noreferrer";
        container.appendChild(a);
      });
    };
    container.appendChild(more);
  }
}

/** Crée la vue d'une réponse de Nova (statique ou en direct). */
function assistantView(data = {}) {
  const row = el("div", "msg assistant");
  row.appendChild(el("div", "avatar"));
  const body = el("div", "body");
  const activities = el("div", "activities");
  const thinking = el("details", "thinking hidden");
  thinking.innerHTML = `<summary>Raisonnement</summary><div class="thought"></div>`;
  const content = el("div", "md");
  const notice = el("div", "notice hidden");
  const sources = el("div", "sources");
  const actions = el("div", "msg-actions");
  body.append(activities, thinking, content, notice, sources, actions);
  row.appendChild(body);

  const view = {
    row, content, text: data.text || "", thought: data.thinking || "", acts: new Map(),
    setActivity(a) {
      let chip = this.acts.get(a.id);
      if (!chip) {
        chip = el("span", "activity");
        this.acts.set(a.id, chip);
        activities.appendChild(chip);
      }
      chip.className = "activity" + (a.done ? "" : " running") + (a.error ? " error" : "");
      chip.innerHTML = `<span>${a.icon}</span><span class="t">${esc(a.text)}</span>`;
      chip.title = a.text;
      chip.dataset.icon = a.icon;
    },
    setThought(t) {
      this.thought = t;
      if (!t.trim() || !state.settings.showThinking) return;
      thinking.classList.remove("hidden");
      thinking.querySelector(".thought").textContent = t;
    },
    render() {
      if (this.text) renderMarkdown(content, this.text);
      else content.innerHTML = row.classList.contains("streaming") ? `<span class="typing"><i></i><i></i><i></i></span>` : "";
    },
    setNotice(msg, kind = "") {
      notice.className = "notice " + kind;
      notice.textContent = msg;
    },
    setSources(list) { sourcesView(sources, list); },
    finish() {
      row.classList.remove("streaming");
      activities.querySelectorAll(".running").forEach((c) => c.classList.remove("running"));
      this.render();
      if (this.text) {
        actions.innerHTML = "";
        const c = el("button", "", "📋 Copier");
        c.onclick = () => copy(this.text, c);
        const s = el("button", "", "🔊 Écouter");
        s.onclick = () => speak(this.text, s);
        actions.append(c, s);
      }
    },
    serialize() {
      return {
        role: "assistant",
        text: this.text,
        thinking: this.thought,
        activities: [...this.acts.entries()].map(([id, chip]) => ({ id, icon: chip.dataset.icon, text: chip.title, error: chip.classList.contains("error") })),
        sources: this._sources || [],
        notice: notice.classList.contains("hidden") ? null : notice.textContent,
      };
    },
  };

  // Restauration d'un message enregistré
  (data.activities || []).forEach((a) => view.setActivity({ ...a, done: true }));
  if (data.thinking) view.setThought(data.thinking);
  if (data.notice) view.setNotice(data.notice);
  if (data.sources) { view._sources = data.sources; view.setSources(data.sources); }
  return view;
}

function renderConversation() {
  const box = $("#messages");
  box.innerHTML = "";
  const conv = state.conv;
  const empty = !conv || conv.display.length === 0;
  $("#welcome").classList.toggle("hidden", !empty);
  if (empty) return;
  for (const item of conv.display) {
    if (item.role === "user") box.appendChild(userView(item.text));
    else {
      const v = assistantView(item);
      box.appendChild(v.row);
      v.finish();
    }
  }
  requestAnimationFrame(() => scrollDown(true));
}

/* ================= Envoi ================= */

function setBusy(busy) {
  state.busy = busy;
  $("#sendBtn").classList.toggle("hidden", busy);
  $("#stopBtn").classList.toggle("hidden", !busy);
  updateSendState();
}

function updateSendState() {
  $("#sendBtn").disabled = !$("#input").value.trim() || state.busy;
}

async function send(text) {
  text = (text ?? $("#input").value).trim();
  if (!text || state.busy) return;

  stopSpeaking();
  const input = $("#input");
  input.value = "";
  autosize();

  if (!state.conv) state.conv = store.newConversation();
  const conv = state.conv;
  const isFirst = conv.display.length === 0;

  $("#welcome").classList.add("hidden");
  const box = $("#messages");
  const uRow = userView(text);
  box.appendChild(uRow);
  conv.display.push({ role: "user", text });

  const view = assistantView();
  view.row.classList.add("streaming");
  view.render();
  box.appendChild(view.row);
  scrollDown(true);

  setBusy(true);
  state.abort = new AbortController();

  let frame = 0;
  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      view.render();
      scrollDown();
    });
  };

  const ui = {
    onText: (d) => { view.text += d; schedule(); },
    onThinking: (d) => { view.setThought(view.thought + d); scrollDown(); },
    onActivity: (a) => { view.setActivity(a); scrollDown(); },
    onSources: (list) => { view._sources = list; view.setSources(list); },
    onNotice: (msg) => view.setNotice(msg),
    onMemoryChanged: () => { updateMemoryCount(); if ($("#memoryModal").open) renderMemories(); },
  };

  try {
    const free = isFree();
    if (free) {
      // Mode gratuit : l'historique est reconstruit depuis l'affichage, on le marque.
      conv.mode = "free";
      await sendMessageFree({ conv, settings: state.settings, userContent: text, ui, signal: state.abort.signal });
    } else {
      conv.mode = "claude";
      await sendMessage({ conv, settings: state.settings, userContent: text, ui, signal: state.abort.signal });
    }
    view.finish();
    conv.display.push(view.serialize());
    if (isFirst) conv.title = makeTitle(text);
    store.saveConversation(conv);
    renderConvList();
    if (state.settings.autoSpeak && view.text) speak(view.text);
  } catch (err) {
    console.error(err);
    conv.display.pop(); // le message utilisateur n'a pas abouti
    const aborted = err?.name === "AbortError" || /abort/i.test(err?.constructor?.name || "");
    if (aborted && view.text) {
      // Réponse partielle conservée à l'écran, mais pas dans l'historique.
      view.setNotice("Réponse interrompue.");
      view.finish();
    } else {
      view.finish();
      const message = isFree() ? explainFreeError(err) : explainError(err);
      view.setNotice(message, "error");
      const retry = el("button", "btn ghost", "Réessayer");
      retry.onclick = () => { uRow.remove(); view.row.remove(); send(text); };
      view.row.querySelector(".notice").appendChild(retry);
      if (!isFree() && /clé api/i.test(message)) openSettings();
    }
    if (conv.display.length) store.saveConversation(conv);
  } finally {
    if (frame) cancelAnimationFrame(frame);
    setBusy(false);
    state.abort = null;
    input.focus();
  }
}

function makeTitle(text) {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > 48 ? t.slice(0, 46) + "…" : t;
}

/* ================= Liste des conversations ================= */

function renderConvList() {
  const list = $("#convList");
  const q = $("#convSearch").value.trim().toLowerCase();
  const convs = store.getConversations().filter((c) =>
    !q || c.title.toLowerCase().includes(q) || c.display.some((d) => d.text?.toLowerCase().includes(q))
  );
  list.innerHTML = "";
  if (!convs.length) {
    list.appendChild(el("div", "conv-empty", q ? "Aucun résultat" : "Tes conversations apparaîtront ici"));
    return;
  }
  const now = new Date();
  const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const group = (iso) => {
    const t = new Date(iso).getTime();
    if (t >= startOfDay) return "Aujourd'hui";
    if (t >= startOfDay - 864e5) return "Hier";
    if (t >= startOfDay - 7 * 864e5) return "7 derniers jours";
    if (t >= startOfDay - 30 * 864e5) return "30 derniers jours";
    return "Plus ancien";
  };
  let current = "";
  for (const c of convs) {
    const g = group(c.updatedAt);
    if (g !== current) {
      current = g;
      list.appendChild(el("div", "conv-group", g));
    }
    const item = el("div", "conv-item" + (state.conv?.id === c.id ? " active" : ""));
    item.innerHTML = `<span class="title">${esc(c.title)}</span>`;
    item.title = c.title;
    item.onclick = () => openConversation(c.id);
    const del = el("button", "del", "🗑");
    del.title = "Supprimer";
    del.onclick = (e) => {
      e.stopPropagation();
      if (!confirm(`Supprimer « ${c.title} » ?`)) return;
      store.deleteConversation(c.id);
      if (state.conv?.id === c.id) newChat();
      renderConvList();
    };
    item.appendChild(del);
    list.appendChild(item);
  }
}

function openConversation(id) {
  if (state.busy) return toast("Patiente, Nova est en train de répondre…");
  const conv = store.getConversation(id);
  if (!conv) return;
  state.conv = conv;
  renderConversation();
  renderConvList();
  closeSidebar();
}

function newChat() {
  if (state.busy) state.abort?.abort();
  state.conv = null;
  renderConversation();
  renderConvList();
  updateGreeting();
  closeSidebar();
  $("#input").focus();
}

/* ================= Réglages ================= */

function applyTheme() {
  document.documentElement.dataset.theme = state.settings.theme;
  $("#themeToggle").textContent = state.settings.theme === "dark" ? "☀️" : "🌙";
  document.querySelector('meta[name="theme-color"]').content = state.settings.theme === "dark" ? "#0b0d17" : "#f7f7fb";
}

function fillModelSelect() {
  const sel = $("#modelSelect");
  if (isFree()) {
    sel.innerHTML = `<option value="free">✦ Nova Gratuite</option>`;
    sel.value = "free";
    sel.title = "Mode gratuit, sans clé API. Ajoute une clé Claude dans les réglages pour débloquer Nova Pro.";
    return;
  }
  sel.title = "";
  sel.innerHTML = MODELS.map((m) => `<option value="${m.id}" title="${esc(m.hint)}">✦ ${esc(m.label)}</option>`).join("");
  sel.value = state.settings.model;
}

function openSettings(onboarding = false) {
  const s = state.settings;
  $("#onboarding").classList.toggle("hidden", !!s.apiKey);
  $("#apiKey").value = s.apiKey;
  $("#userName").value = s.userName;
  $("#effort").value = s.effort;
  $("#wikiLang").value = s.wikiLang;
  $("#showThinking").checked = s.showThinking;
  $("#autoSpeak").checked = s.autoSpeak;
  $("#googleKey").value = s.googleKey;
  $("#googleCx").value = s.googleCx;
  $("#keyStatus").className = "hint";
  $("#keyStatus").textContent = "Stockée localement, envoyée uniquement à api.anthropic.com.";
  $("#settingsModal").showModal();

}

async function saveSettingsFromForm() {
  const apiKey = $("#apiKey").value.trim();
  const status = $("#keyStatus");
  const keyChanged = apiKey && apiKey !== state.settings.apiKey;
  if (keyChanged) {
    status.className = "hint";
    status.textContent = "Vérification de la clé…";
    try {
      await testApiKey(apiKey);
    } catch (err) {
      status.className = "hint err";
      status.textContent = explainError(err);
      return;
    }
  }
  state.settings = store.saveSettings({
    apiKey,
    userName: $("#userName").value.trim(),
    effort: $("#effort").value,
    wikiLang: $("#wikiLang").value,
    showThinking: $("#showThinking").checked,
    autoSpeak: $("#autoSpeak").checked,
    googleKey: $("#googleKey").value.trim(),
    googleCx: $("#googleCx").value.trim(),
  });
  $("#settingsModal").close();
  updateGreeting();
  fillModelSelect();
  toast(keyChanged ? "Clé ajoutée : Nova Pro est prête ✨" : !apiKey ? "Mode gratuit activé" : "Réglages enregistrés");
}

/* ================= Mémoire ================= */

function updateMemoryCount() {
  $("#memoryCount").textContent = store.getMemories().length;
}

function renderMemories() {
  const list = $("#memoryList");
  const memories = store.getMemories();
  list.innerHTML = "";
  if (!memories.length) {
    list.appendChild(el("li", "memory-empty", "Nova ne sait encore rien de toi. Parle-lui de toi, ou ajoute un souvenir ci-dessus."));
    list.firstChild.style.background = "none";
    list.firstChild.style.border = "none";
    return;
  }
  for (const m of memories.slice().reverse()) {
    const li = el("li");
    li.innerHTML = `<span class="cat">${esc(m.category)}</span>`;
    const fact = el("span", "fact");
    fact.textContent = m.fact;
    fact.contentEditable = "true";
    fact.spellcheck = false;
    fact.title = "Clique pour modifier";
    fact.onblur = () => {
      const v = fact.textContent.trim();
      if (!v) { store.deleteMemory(m.id); renderMemories(); updateMemoryCount(); }
      else if (v !== m.fact) { store.updateMemory(m.id, v); toast("Souvenir modifié"); }
    };
    fact.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); fact.blur(); } };
    const del = el("button", "", "✕");
    del.title = "Oublier";
    del.onclick = () => { store.deleteMemory(m.id); renderMemories(); updateMemoryCount(); };
    li.append(fact, del);
    list.appendChild(li);
  }
}

/* ================= Voix ================= */

function plainText(md) {
  return md
    .replace(/```[\s\S]*?```/g, " (bloc de code) ")
    .replace(/!\[[^\]]*]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/[#*_>`|~-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

let speakingBtn = null;
function stopSpeaking() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  if (speakingBtn) speakingBtn.textContent = "🔊 Écouter";
  speakingBtn = null;
}
function speak(text, btn) {
  if (!("speechSynthesis" in window)) return toast("Lecture vocale non disponible sur ce navigateur");
  if (btn && speakingBtn === btn) return stopSpeaking();
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(plainText(text));
  u.lang = "fr-FR";
  const voices = speechSynthesis.getVoices();
  const voice = voices.find((v) => v.lang.startsWith("fr") && /female|amélie|audrey|marie|google/i.test(v.name)) || voices.find((v) => v.lang.startsWith("fr"));
  if (voice) u.voice = voice;
  u.rate = 1.03;
  if (btn) { speakingBtn = btn; btn.textContent = "⏹ Arrêter"; }
  u.onend = () => { if (speakingBtn === btn) stopSpeaking(); };
  speechSynthesis.speak(u);
}

function setupMic() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const btn = $("#micBtn");
  if (!SR) { btn.classList.add("hidden"); return; }
  let rec = null;
  btn.onclick = () => {
    if (rec) { rec.stop(); return; }
    rec = new SR();
    rec.lang = "fr-FR";
    rec.interimResults = true;
    rec.continuous = false;
    const base = $("#input").value ? $("#input").value + " " : "";
    rec.onresult = (e) => {
      const transcript = [...e.results].map((r) => r[0].transcript).join("");
      $("#input").value = base + transcript;
      autosize();
      updateSendState();
    };
    rec.onerror = (e) => { if (e.error !== "aborted") toast("Micro : " + (e.error === "not-allowed" ? "accès refusé" : e.error)); };
    rec.onend = () => { btn.classList.remove("listening"); rec = null; };
    btn.classList.add("listening");
    rec.start();
  };
}

/* ================= Divers ================= */

function autosize() {
  const t = $("#input");
  t.style.height = "auto";
  t.style.height = Math.min(t.scrollHeight, 220) + "px";
}

function updateGreeting() {
  const h = new Date().getHours();
  const hello = h < 5 ? "Bonne nuit" : h < 18 ? "Bonjour" : "Bonsoir";
  const name = state.settings.userName;
  $("#greeting").textContent = name ? `${hello} ${name}, que puis-je faire pour toi\u00a0? ✨` : "Salut, moi c'est Nova ✨";
}

function renderSuggestions() {
  const box = $("#suggestions");
  box.innerHTML = "";
  for (const s of SUGGESTIONS) {
    const b = el("button", "suggestion", `<b>${esc(s.t)}</b><span>${esc(s.d)}</span>`);
    b.type = "button";
    b.onclick = () => send(s.q);
    box.appendChild(b);
  }
}

function openSidebar() { $("#app").classList.add("sidebar-open"); }
function closeSidebar() { $("#app").classList.remove("sidebar-open"); }

/* ================= Événements ================= */

function bind() {
  $("#composer").addEventListener("submit", (e) => { e.preventDefault(); send(); });
  const input = $("#input");
  input.addEventListener("input", () => { autosize(); updateSendState(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing && !matchMedia("(pointer: coarse)").matches) {
      e.preventDefault();
      send();
    }
  });
  $("#stopBtn").onclick = () => state.abort?.abort();
  $("#newChat").onclick = newChat;
  $("#convSearch").addEventListener("input", renderConvList);
  $("#openSidebar").onclick = openSidebar;
  $("#closeSidebar").onclick = closeSidebar;
  $("#scrim").onclick = closeSidebar;

  $("#modelSelect").onchange = (e) => {
    if (isFree()) {
      toast("Ajoute une clé Claude dans les réglages pour choisir un autre modèle");
      return;
    }
    state.settings = store.saveSettings({ model: e.target.value });
    const m = MODELS.find((x) => x.id === e.target.value);
    if (m) toast(`${m.label} — ${m.hint}`);
  };
  $("#themeToggle").onclick = () => {
    state.settings = store.saveSettings({ theme: state.settings.theme === "dark" ? "light" : "dark" });
    applyTheme();
  };

  // Réglages
  $("#openSettings").onclick = () => { closeSidebar(); openSettings(); };
  $("#saveSettings").onclick = saveSettingsFromForm;
  $("#toggleKey").onclick = () => {
    const k = $("#apiKey");
    k.type = k.type === "password" ? "text" : "password";
  };
  $("#exportBtn").onclick = () => {
    const blob = new Blob([JSON.stringify(store.exportAll(), null, 2)], { type: "application/json" });
    const a = el("a");
    a.href = URL.createObjectURL(blob);
    a.download = `nova-sauvegarde-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };
  $("#importFile").onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      store.importAll(JSON.parse(await file.text()));
      state.settings = store.getSettings();
      applyTheme(); fillModelSelect(); renderConvList(); updateMemoryCount(); updateGreeting();
      toast("Sauvegarde importée ✓");
    } catch (err) {
      toast("Import impossible : " + err.message);
    }
    e.target.value = "";
  };
  $("#wipeChats").onclick = () => {
    if (!confirm("Effacer toutes les conversations ? (La mémoire de Nova est conservée.)")) return;
    store.clearConversations();
    newChat();
    toast("Conversations effacées");
  };

  // Mémoire
  $("#openMemory").onclick = () => { closeSidebar(); renderMemories(); $("#memoryModal").showModal(); };
  $("#lightbox").onclick = (e) => { if (!e.target.closest(".lb-open")) $("#lightbox").close(); };
  $("#closeMemory").onclick = () => $("#memoryModal").close();
  $("#addMemoryForm").onsubmit = (e) => {
    e.preventDefault();
    const v = $("#newMemory").value.trim();
    if (!v) return;
    store.addMemory(v, "ajouté par toi");
    $("#newMemory").value = "";
    renderMemories();
    updateMemoryCount();
  };
  $("#clearMemory").onclick = () => {
    if (!confirm("Nova va tout oublier de toi. Continuer ?")) return;
    store.clearMemories();
    renderMemories();
    updateMemoryCount();
  };

  // Fermer les fenêtres en cliquant à l'extérieur
  for (const d of document.querySelectorAll("dialog")) {
    d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
  }

  // Raccourci : Ctrl/Cmd + K = nouvelle conversation
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); newChat(); }
  });

  if ("speechSynthesis" in window) speechSynthesis.onvoiceschanged = () => {};
}

/* ================= Démarrage ================= */

function init() {
  applyTheme();
  fillModelSelect();
  renderSuggestions();
  updateGreeting();
  updateMemoryCount();
  renderConvList();
  renderConversation();
  setupMic();
  bind();
  updateSendState();
  $("#input").focus();
  // Précharge le service gratuit pour une première réponse plus rapide.
  if (isFree()) loadPuter().catch(() => {});
}

init();
