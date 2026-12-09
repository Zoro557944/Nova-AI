// Mode gratuit de Nova : aucune clé API.
// Utilise Puter.js (https://puter.com) : l'utilisateur se connecte une fois avec un compte Puter gratuit,
// et Puter fournit l'accès aux modèles d'IA. Les outils (Wikipédia, images, mémoire, web) restent ceux de Nova.

import { buildTools, runClientTool, describeTool } from "./tools.js?v=202612090723";
import { buildSystemPrompt } from "./nova.js?v=202612090723";

const PUTER_SRC = "https://js.puter.com/v2/";
// Modèles essayés dans l'ordre ; le premier qui répond est retenu pour la session.
const CANDIDATE_MODELS = ["claude-sonnet-4-5", "claude-sonnet-4", "gpt-5-mini", "gpt-4o-mini", null];
// Nombre maximal de tours de recherche selon la « profondeur de réflexion » choisie dans les réglages.
// Au-delà, Nova doit répondre avec ce qu'elle a trouvé.
const SEARCH_ROUNDS = { low: 1, medium: 2, high: 4, xhigh: 7 };
const SEARCH_HINT = {
  low: "Mode rapide : réponds directement avec tes connaissances ; ne fais une seule recherche que si la question porte sur une info récente ou que tu ignores.",
  medium: "Mode équilibré : réponds directement si tu connais bien le sujet ; sinon fais 1 recherche (2 au maximum), lance-les en même temps si besoin, puis réponds.",
  high: "Mode approfondi : fais les recherches utiles (jusqu'à 4 tours) pour une réponse fiable et complète.",
  xhigh: "Mode très approfondi : prends le temps de vérifier et de croiser plusieurs recherches avant de répondre.",
};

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
    description: "Recherche Google (actualité, jeux vidéo, prix, infos récentes). Renvoie titres, liens et extraits. Une ou deux recherches suffisent généralement.",
    input_schema: { type: "object", properties: { query: { type: "string", description: "Requête de recherche" } }, required: ["query"] },
  },
  {
    name: "web_fetch",
    description: "Lit le texte d'une page web à partir de son URL (par ex. un lien trouvé avec web_search).",
    input_schema: { type: "object", properties: { url: { type: "string", description: "URL complète https://…" } }, required: ["url"] },
  },
];

/** fetch sans restriction CORS via le réseau de Puter, si disponible. */
// Sur Netlify, une petite fonction serveur (netlify/functions/web.mjs) lit les pages à notre place.
const SERVER_PROXY = "/.netlify/functions/web";
let serverProxyOk = !/github\.io$/.test(location.hostname); // inutile d'essayer là où il n'existe pas

async function puterFetch(url) {
  if (serverProxyOk) {
    try {
      const res = await fetch(`${SERVER_PROXY}?url=${encodeURIComponent(url)}`);
      if (res.status === 404) serverProxyOk = false;
      else if (res.ok) return await res.text();
      else throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      if (err instanceof TypeError) serverProxyOk = false; // réseau / fonction absente
      else throw err;
    }
  }
  const puter = await loadPuter();
  if (!puter.net?.fetch) throw new Error("lecture web indisponible en mode gratuit");
  const res = await puter.net.fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

/** Recherche Google directe (page de résultats HTML), sans clé API. */
async function googleWebSearch(query) {
  const html = await puterFetch(`https://www.google.com/search?q=${encodeURIComponent(query)}&hl=fr&gbv=1&num=10&pws=0`);
  const doc = new DOMParser().parseFromString(html, "text/html");
  const seen = new Set();
  const results = [];
  for (const a of doc.querySelectorAll("a[href]")) {
    let href = a.getAttribute("href") || "";
    const m = href.match(/^\/url\?(?:.*&)?q=([^&]+)/);
    if (m) href = decodeURIComponent(m[1]);
    if (!/^https?:\/\//.test(href)) continue;
    let host;
    try { host = new URL(href).hostname; } catch { continue; }
    if (/(^|\.)google\.|gstatic\.com$|googleusercontent/.test(host)) continue;
    const h3 = a.querySelector("h3") || a.querySelector("div[role=heading]");
    if (!h3 || seen.has(href)) continue;
    seen.add(href);
    const box = a.closest("div.g, div.Gx5Zad, div.MjjYud") || a.parentElement?.parentElement?.parentElement;
    const title = h3.textContent.trim();
    const snippet = (box?.textContent || "").replace(title, "").replace(/\s+/g, " ").trim().slice(0, 300);
    results.push({ title, url: href, snippet });
    if (results.length >= 8) break;
  }
  if (!results.length) throw new Error("aucun résultat exploitable (Google a peut-être bloqué la requête)");
  return results;
}

async function freeWebSearch(query) {
  // Google et DuckDuckGo sont interrogés en même temps : on garde Google s'il répond, sinon DuckDuckGo, sans attendre.
  const duck = duckWebSearch(query).catch(() => []);
  let results = [];
  try {
    results = await googleWebSearch(query);
  } catch {
    results = await duck;
  }
  if (!results.length) return { content: `Aucun résultat web pour « ${query} ».` };
  return { content: results.map((r, i) => `${i + 1}. ${r.title}\n${r.url}\n${r.snippet}`).join("\n\n") };
}

async function duckWebSearch(query) {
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
  return results;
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
    content: `Titre : ${doc.title}\n${images.length ? `Image principale de la page : ${images[0]}\n` : ""}\n${text.slice(0, 6000)}`,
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
      const opts = tools ? { tools } : {};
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

/** Message utilisateur avec fichiers joints (format compatible OpenAI). */
function freeUserContent(text, attachments = [], withImages = true) {
  let body = text;
  for (const a of attachments) {
    if (a.kind === "text") body = `Fichier joint « ${a.name} » :\n\`\`\`\n${a.text}\n\`\`\`\n\n` + body;
    if (a.kind === "pdf") body = `(L'utilisateur a joint le PDF « ${a.name} », mais il n'est lisible qu'en mode Pro avec une clé Claude. Dis-le-lui gentiment et propose-lui de copier-coller le texte.)\n\n` + body;
  }
  const images = withImages ? attachments.filter((a) => a.kind === "image") : [];
  if (!images.length) return body;
  return [{ type: "text", text: body }, ...images.map((a) => ({ type: "image_url", image_url: { url: a.dataUrl } }))];
}

export async function sendMessageFree({ conv, settings, userContent, attachments = [], ui, signal }) {
  const puter = await loadPuter();
  const effort = SEARCH_ROUNDS[settings.effort] ? settings.effort : "medium";
  const maxRounds = SEARCH_ROUNDS[effort];
  const tools = [...buildTools(settings).filter((t) => t.input_schema), ...FREE_EXTRA_TOOLS];
  const oaTools = toOpenAITools(tools);

  // L'historique est reconstruit à partir de ce qui est affiché (texte uniquement).
  const history = conv.display
    .filter((d) => d.text)
    .slice(-20)
    .map((d) => ({ role: d.role, content: d.text }));
  const messages = [
    { role: "system", content: buildSystemPrompt(settings) + `\n\n(${SEARCH_HINT[effort]} N'invente jamais de faits récents. Si tu as besoin de plusieurs outils, appelle-les tous dans le même tour.)` },
    ...history.slice(0, -1), // le dernier élément est le message utilisateur qu'on ajoute juste après
    { role: "user", content: freeUserContent(userContent, attachments) },
  ];
  const userIndex = messages.length - 1;
  let imagesDropped = !attachments.some((a) => a.kind === "image");

  const sources = [];
  let fullText = "";

  for (let iter = 0; iter <= maxRounds; iter++) {
    if (signal?.aborted) throw new DOMException("Interrompu", "AbortError");
    const lastRound = iter === maxRounds;
    if (lastRound) {
      // Trop de recherches : on demande une réponse finale, sans outils.
      messages.push({ role: "user", content: "(Note système : tu as fait assez de recherches. Rédige maintenant ta réponse finale à partir de ce que tu as trouvé, sans appeler d'outil.)" });
    }
    let res;
    try {
      res = await chat(puter, messages, lastRound ? undefined : oaTools);
    } catch (err) {
      // Le modèle n'accepte peut-être pas les images : on réessaie sans, en le prévenant.
      if (!imagesDropped) {
        imagesDropped = true;
        messages[userIndex].content = freeUserContent(
          userContent + "\n\n(Note : l'utilisateur a joint une image, mais elle n'a pas pu être transmise. Dis-le-lui et propose-lui de décrire l'image.)",
          attachments,
          false
        );
        iter--;
        continue;
      }
      if (!fullText && iter === 0) throw err; // vrai problème (compte, réseau) : on le signale
      break; // sinon on garde ce qu'on a déjà
    }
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
    if (!calls.length || lastRound) break;

    messages.push({ role: "assistant", content: text || null, tool_calls: calls });
    // Tous les outils demandés dans ce tour s'exécutent en parallèle.
    const results = await Promise.all(
      calls.map(async (call) => {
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
        if (r.memoryChanged) ui.onMemoryChanged();
        const content = Array.isArray(r.content) ? r.content.filter((c) => c.type === "text").map((c) => c.text).join("\n") : r.content;
        return { role: "tool", tool_call_id: call.id, content: String(content) };
      })
    );
    messages.push(...results);
  }

  if (!fullText.trim()) {
    // Dernier recours : une demande simple, sans outils, pour toujours répondre quelque chose.
    try {
      const res = await chat(puter, [...messages, { role: "user", content: "(Note système : réponds maintenant à la question de l'utilisateur, sans outil.)" }], undefined);
      fullText = messageText(res.message || res).trim();
    } catch { /* ignoré */ }
    if (!fullText) fullText = "Désolée, je n'ai pas réussi à finaliser ma réponse cette fois-ci 😕 Tu peux reformuler ta question ou la reposer ?";
    ui.onText(fullText);
  }
  return { text: fullText, sources };
}

export function explainFreeError(err) {
  if (err?.name === "AbortError") return "Réponse interrompue.";
  const msg = String(err?.message || err?.error?.message || err || "");
  if (/insufficient|funds|credit|quota|limit/i.test(msg)) return "Le quota gratuit de ton compte Puter est épuisé pour le moment. Réessaie plus tard, ou ajoute une clé Claude dans les réglages.";
  if (/auth|sign|login|cancel/i.test(msg)) return "Connexion à Puter nécessaire : crée un compte gratuit (ou connecte-toi) dans la fenêtre qui s'ouvre, puis réessaie.";
  return `Mode gratuit : ${msg || "erreur inconnue"}`;
}
