// Stockage local : réglages, mémoire à long terme et conversations.
// Tout reste dans le navigateur de l'utilisateur (localStorage).

const KEYS = {
  settings: "nova.settings.v1",
  memories: "nova.memories.v1",
  conversations: "nova.conversations.v1",
};

const DEFAULT_SETTINGS = {
  apiKey: "",
  model: "claude-opus-5-5",
  effort: "medium",
  userName: "",
  wikiLang: "fr",
  googleKey: "",
  googleCx: "",
  theme: "dark",
  showThinking: true,
  autoSpeak: false,
};

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (err) {
    console.warn("Stockage local plein ou indisponible", err);
    return false;
  }
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

/* ---------------- Réglages ---------------- */

export function getSettings() {
  return { ...DEFAULT_SETTINGS, ...read(KEYS.settings, {}) };
}

export function saveSettings(patch) {
  const next = { ...getSettings(), ...patch };
  write(KEYS.settings, next);
  return next;
}

/* ---------------- Mémoire à long terme ---------------- */

export function getMemories() {
  return read(KEYS.memories, []);
}

function saveMemories(list) {
  write(KEYS.memories, list);
}

export function addMemory(fact, category = "général") {
  const text = String(fact || "").trim();
  if (!text) return null;
  const list = getMemories();
  const existing = list.find((m) => m.fact.toLowerCase() === text.toLowerCase());
  if (existing) return existing;
  const item = { id: uid(), fact: text, category: String(category || "général").trim(), createdAt: new Date().toISOString() };
  list.push(item);
  saveMemories(list);
  return item;
}

export function updateMemory(id, fact) {
  const list = getMemories();
  const item = list.find((m) => m.id === id);
  if (!item) return null;
  item.fact = String(fact).trim();
  saveMemories(list);
  return item;
}

export function deleteMemory(id) {
  const list = getMemories();
  const next = list.filter((m) => m.id !== id);
  saveMemories(next);
  return list.length !== next.length;
}

/** Supprime les souvenirs dont le texte contient `query` (insensible à la casse). */
export function forgetMatching(query) {
  const q = String(query || "").toLowerCase().trim();
  if (!q) return [];
  const list = getMemories();
  const removed = list.filter((m) => m.fact.toLowerCase().includes(q) || m.id === query);
  saveMemories(list.filter((m) => !removed.includes(m)));
  return removed;
}

export function clearMemories() {
  saveMemories([]);
}

export function replaceMemories(list) {
  if (!Array.isArray(list)) return;
  saveMemories(
    list
      .filter((m) => m && typeof m.fact === "string")
      .map((m) => ({ id: m.id || uid(), fact: m.fact, category: m.category || "général", createdAt: m.createdAt || new Date().toISOString() }))
  );
}

/* ---------------- Conversations ---------------- */

export function getConversations() {
  return read(KEYS.conversations, []).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getConversation(id) {
  return getConversations().find((c) => c.id === id) || null;
}

export function newConversation() {
  const now = new Date().toISOString();
  return {
    id: uid(),
    title: "Nouvelle conversation",
    createdAt: now,
    updatedAt: now,
    // Figés au premier message pour garder un préfixe stable (cache + réflexion préservée)
    system: null,
    model: null,
    messages: [], // messages bruts envoyés à l'API
    display: [], // ce qui est affiché à l'écran
    container: null,
  };
}

/** Copie allégée pour le stockage : les images et PDF envoyés sont remplacés par une mention. */
function lighten(conv) {
  const strip = (content) =>
    Array.isArray(content)
      ? content.map((b) => {
          if (b?.source?.type === "base64") return { type: "text", text: `[${b.type === "document" ? "PDF" : "image"} envoyé(e) plus tôt${b.title ? ` : ${b.title}` : ""}]` };
          if (b?.type === "tool_result" && Array.isArray(b.content)) return { ...b, content: strip(b.content) };
          return b;
        })
      : content;
  return { ...conv, messages: (conv.messages || []).map((m) => ({ ...m, content: strip(m.content) })) };
}

export function saveConversation(conv) {
  conv.updatedAt = new Date().toISOString();
  const list = read(KEYS.conversations, []).filter((c) => c.id !== conv.id);
  list.push(lighten(conv));
  if (!write(KEYS.conversations, list)) {
    // Stockage plein : on retire les plus anciennes conversations puis on réessaie.
    list.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
    while (list.length > 1) {
      list.shift();
      if (write(KEYS.conversations, list)) break;
    }
  }
}

export function deleteConversation(id) {
  write(KEYS.conversations, read(KEYS.conversations, []).filter((c) => c.id !== id));
}

export function clearConversations() {
  write(KEYS.conversations, []);
}

/* ---------------- Export / import ---------------- */

export function exportAll() {
  const settings = getSettings();
  delete settings.apiKey;
  delete settings.googleKey;
  return { app: "Nova", version: 1, exportedAt: new Date().toISOString(), settings, memories: getMemories(), conversations: read(KEYS.conversations, []) };
}

export function importAll(data) {
  if (!data || data.app !== "Nova") throw new Error("Fichier non reconnu");
  if (Array.isArray(data.memories)) replaceMemories(data.memories);
  if (Array.isArray(data.conversations)) write(KEYS.conversations, data.conversations);
  if (data.settings) saveSettings(data.settings);
}
