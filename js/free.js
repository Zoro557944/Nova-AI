// Mode gratuit de Nova : aucune clé API.
// Utilise Puter.js (https://puter.com) : l'utilisateur se connecte une fois avec un compte Puter gratuit,
// et Puter fournit l'accès aux modèles d'IA. Les outils (Wikipédia, images, mémoire, web) restent ceux de Nova.

import { buildTools, runClientTool, describeTool } from "./tools.js";
import { buildSystemPrompt } from "./nova.js";

const PUTER_SRC = "https://js.puter.com/v2/";
// Modèles essayés dans l'ordre ; le premier qui répond est retenu pour la session.
const CANDIDATE_MODELS = ["claude-sonnet-4-5", "claude-sonnet-4", "gpt-5-mini", "gpt-4o-mini", null];
const MAX_ITERATIONS = 8;

let puterPromise = null;
let workingModel; // undefined = pas encore trouvé

export function loadPuter() {
  if (window.puter) return Promise.resolve(window.puter);
  if (!puterPromise) {
    puterPromise = new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = PUTER_SRC;
      s.async = true;
      s.onload = () => (window.puter ? resolve(window.puter) : reject(new Error("Puter indisponible")));
      s.onerror = () => {
        puterPromise = null;
        reject(new Error("Impossible de charger le service gratuit (Puter). Vérifie ta connexion ou un bloqueur de pubs."));
      };
      document.head.appendChild(s);
    });
  }
  return puterPromise;
}

/* ---------------- Outils supplémentaires du mode gratuit ---------------- */

const FREE_EXTRA_TOOLS = [
  {
    name: "web_search",
    description: "Recherche sur le web (actualité, jeux vidéo, prix, infos récentes). Renvoie titres, liens et extraits.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Requête de recherche" } }, required: ["query"] },
  },
  {
    name: "web_fetch",
    description: "Lit le texte d'une page web à partir de son URL (par ex. un lien trouvé avec web_search).",
    input_schema: { type: "object", properties: { url: { type: "string", description: "URL complète https://…" } }, required: ["url"] },
  },
];

/** fetch sans restriction CORS via le réseau de Puter, si disponible. */
async function puterFetch(url) {
  const puter = await loadPuter();
  if (!puter.net?.fetch) throw new Error("lecture web indisponible en mode gratuit");
  const res = await puter.net.fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function freeWebSearch(query) {
  const html = await puterFetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const results = [...doc.querySelectorAll(".result")].slice(0, 8).map((r) => {
    const a = r.querySelector("a.result__a");
    let url = a?.getAttribute("href") || "";
    const m = url.match(/[?&]uddg=([^&]+)/);
    if (m) url = decodeURIComponent(m[1]);
    if (url.startsWith("//")) url = "https:" + url;
    return { title: a?.textContent.trim() || url, url, snippet: r.querySelector(".result__snippet")?.textContent.trim() || "" };
  }).filter((r) => /^https?:\/\//.test(r.url));
  if (!results.length) return { content: `Aucun résultat web pour « ${query} ».`, sources: [] };
  return {
    content: results.map((r, i) => `${i + 1}. ${r.title}\n${r.url}\n${r.snippet}`).join("\n\n"),
    sources: results.map((r) => ({ title: r.title, url: r.url })),
  };
}

async function freeWebFetch(url) {
  if (!/^https?:\/\//.test(url)) return { content: "URL invalide.", isError: true };
  const html = await puterFetch(url);
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script,style,noscript,nav,footer,header,svg,iframe").forEach((n) => n.remove());
  const images = [...doc.querySelectorAll("meta[property='og:image'], meta[name='twitter:image']")]
    .map((m) => m.content).filter((u) => /^https:\/\//.test(u));
  const text = (doc.body?.innerText || doc.body?.textContent || "").replace(/\s+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  return {
    content: `Titre : ${doc.title}\n${images.length ? `Image principale de la page : ${images[0]}\n` : ""}\n${text.slice(0, 9000)}`,
    sources: [{ title: doc.title || url, url }],
  };
}

/* ---------------- Conversion des formats ---------------- */

function toOpenAITools(tools) {
  return tools
    .filter((t) => t.input_schema)
    .map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.input_schema } }));
}

function messageText(message) {
  if (!message) return "";
  const c = message.content;
  if (typeof c === "string") return c;
  if (Array.isArray(c)) return c.map((b) => (typeof b === "string" ? b : b.text || "")).join("");
  return "";
}

function parseArgs(raw) {
  if (raw && typeof raw === "object") return raw;
  try { return JSON.parse(raw || "{}"); } catch { return null; }
}

/** Appelle Puter en essayant les modèles candidats jusqu'à en trouver un qui fonctionne. */
async function chat(puter, messages, tools) {
  const models = workingModel !== undefined ? [workingModel] : CANDIDATE_MODELS;
  let lastErr;
  for (const model of models) {
    try {
      const opts = { tools };
      if (model) opts.model = model;
      const res = await puter.ai.chat(messages, opts);
      if (res?.error) throw new Error(typeof res.error === "string" ? res.error : res.error.message || "erreur");
      workingModel = model;
      return res;
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || err?.error?.message || err);
      // Problème de compte / quota : inutile d'essayer d'autres modèles.
      if (/insufficient|quota|limit|funds|credit|auth|sign/i.test(msg) && !/model/i.test(msg)) break;
    }
  }
  throw lastErr || new Error("Le service gratuit n'a pas répondu.");
}

/* ---------------- Boucle principale ---------------- */

export async function sendMessageFree({ conv, settings, userContent, ui, signal }) {
  const puter = await loadPuter();
  const tools = [...buildTools(settings).filter((t) => t.input_schema), ...FREE_EXTRA_TOOLS];
  const oaTools = toOpenAITools(tools);

  // L'historique est reconstruit à partir de ce qui est affiché (texte uniquement).
  const history = conv.display
    .filter((d) => d.text)
    .slice(-20)
    .map((d) => ({ role: d.role, content: d.text }));
  const messages = [
    { role: "system", content: buildSystemPrompt(settings) + "\n\n(Mode gratuit : n'invente jamais de faits récents, utilise tes outils web_search, wikipedia et image_search.)" },
    ...history.slice(0, -1), // le dernier élément est le message utilisateur qu'on ajoute juste après
    { role: "user", content: userContent },
  ];

  const sources = [];
  let fullText = "";

  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    if (signal?.aborted) throw new DOMException("Interrompu", "AbortError");
    const res = await chat(puter, messages, oaTools);
    if (signal?.aborted) throw new DOMException("Interrompu", "AbortError");

    const msg = res.message || res;
    const text = messageText(msg) || (typeof res === "string" ? res : "");
    let calls = msg.tool_calls || [];
    // Certains modèles renvoient leurs appels d'outils au format Anthropic (blocs tool_use).
    if (!calls.length && Array.isArray(msg.content)) {
      calls = msg.content
        .filter((b) => b?.type === "tool_use")
        .map((b) => ({ id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
    }

    if (text.trim()) {
      const add = (fullText ? "\n\n" : "") + text;
      fullText += add;
      ui.onText(add);
    }
    if (!calls.length) break;

    messages.push({ role: "assistant", content: text || null, tool_calls: calls });
    for (const call of calls) {
      const name = call.function?.name;
      const input = parseArgs(call.function?.arguments);
      ui.onActivity({ id: call.id, ...describeTool(name, input || {}), done: false });
      let r;
      try {
        if (!input) r = { content: "Arguments illisibles, réessaie.", isError: true };
        else if (name === "web_search") r = await freeWebSearch(String(input.query || ""));
        else if (name === "web_fetch") r = await freeWebFetch(String(input.url || ""));
        else r = await runClientTool({ name, input }, tools, settings);
      } catch (err) {
        r = { content: `Erreur : ${err.message || err}`, isError: true };
      }
      ui.onActivity({ id: call.id, ...describeTool(name, input || {}), done: true, error: r.isError });
      if (r.sources) {
        for (const s of r.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
        ui.onSources([...sources]);
      }
      if (r.memoryChanged) ui.onMemoryChanged();
      const content = Array.isArray(r.content) ? r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n") : r.content;
      messages.push({ role: "tool", tool_call_id: call.id, content: String(content) });
    }
  }

  if (!fullText.trim()) throw new Error("Le service gratuit n'a renvoyé aucune réponse. Réessaie dans un instant.");
  return { text: fullText, sources };
}

export function explainFreeError(err) {
  if (err?.name === "AbortError") return "Réponse interrompue.";
  const msg = String(err?.message || err?.error?.message || err || "");
  if (/insufficient|funds|credit|quota|limit/i.test(msg)) return "Le quota gratuit de ton compte Puter est épuisé pour le moment. Réessaie plus tard, ou ajoute une clé Claude dans les réglages.";
  if (/auth|sign|login|cancel/i.test(msg)) return "Connexion à Puter nécessaire : crée un compte gratuit (ou connecte-toi) dans la fenêtre qui s'ouvre, puis réessaie.";
  return `Mode gratuit : ${msg || "erreur inconnue"}`;
}
