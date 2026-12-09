// Outils de Nova.
// - Outils serveur (exécutés chez Anthropic) : recherche web et lecture de pages.
// - Outils client (exécutés ici, dans le navigateur) : Wikipédia, Google, mémoire.

import { addMemory, forgetMatching, getMemories } from "./store.js?v=202612090723";

const MAX_CHARS = 9000;

const truncate = (s, n = MAX_CHARS) => (s.length > n ? s.slice(0, n) + "\n…[texte tronqué]" : s);

/* ---------------- Définitions envoyées à l'API ---------------- */

export function buildTools(settings) {
  const tools = [
    { type: "web_search_20260318", name: "web_search", max_uses: { low: 2, medium: 3, high: 5, xhigh: 8 }[settings.effort] || 3 },
    { type: "web_fetch_20260318", name: "web_fetch", max_uses: { low: 1, medium: 2, high: 4, xhigh: 6 }[settings.effort] || 2 },
    {
      name: "wikipedia",
      description:
        "Cherche dans l'encyclopédie Wikipédia et renvoie le texte des articles les plus pertinents. " +
        "Idéal pour l'histoire, les personnages célèbres, la géographie, les sciences, les définitions. " +
        "Utilise la langue de l'utilisateur sauf si une autre édition est plus riche sur le sujet.",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Sujet ou titre d'article à chercher" },
          lang: { type: "string", description: "Code de langue Wikipédia, ex. fr, en, es, de" },
        },
        required: ["query", "lang"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
    {
      name: "remember",
      description:
        "Enregistre un fait durable sur l'utilisateur dans la mémoire à long terme de Nova " +
        "(prénom, goûts, projets, préférences, personnes importantes, ce qu'il a demandé de retenir). " +
        "N'enregistre pas les informations banales ou passagères. Un fait = une phrase courte et autonome.",
      input_schema: {
        type: "object",
        properties: {
          fact: { type: "string", description: "Le fait à retenir, rédigé à la 3e personne, ex. « Il s'appelle Max et adore GTA. »" },
          category: { type: "string", description: "Catégorie courte : identité, goûts, projets, préférences, relations, autre" },
        },
        required: ["fact", "category"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
    {
      name: "forget",
      description: "Efface de la mémoire à long terme les souvenirs qui contiennent le texte donné, quand l'utilisateur le demande ou qu'un fait est devenu faux.",
      input_schema: {
        type: "object",
        properties: { query: { type: "string", description: "Texte (ou identifiant) du souvenir à effacer" } },
        required: ["query"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
    {
      name: "recall",
      description: "Relit toute la mémoire à long terme actuelle (utile si des souvenirs ont pu être ajoutés pendant la conversation).",
      input_schema: { type: "object", properties: {}, additionalProperties: false },
      eager_input_streaming: true,
    },
    {
      name: "image_search",
      description:
        "Trouve de VRAIES images existantes sur Internet (pas de création d'image) pour montrer à l'utilisateur un objet, " +
        "un personnage, un véhicule, un lieu, une œuvre, un objet de jeu vidéo, etc. Cherche dans le wiki Fandom du jeu ou de l'univers " +
        "concerné (paramètre wiki), Wikimedia Commons, Wikipédia et Google Images si configuré. Renvoie des URL d'images avec leur page source, " +
        "et te montre les premières images pour que tu vérifies qu'elles correspondent. " +
        "Pour un jeu vidéo, donne le nom exact de l'objet dans le jeu (souvent en anglais) et le sous-domaine Fandom : " +
        "gta (Grand Theft Auto), minecraft, fortnite, reddeadredemption, eldenring, zelda, pokemon, marvel, starwars, harrypotter, onepiece, naruto…",
      input_schema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Ce qu'il faut montrer, ex. « Vangelico Gold Watch GTA VI » ou « Napoléon portrait David »" },
          wiki: { type: "string", description: "Sous-domaine Fandom optionnel, ex. « gta ». Laisse vide pour un sujet général." },
          lang: { type: "string", description: "Code de langue Wikipédia, ex. fr ou en" },
        },
        required: ["query"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
    {
      name: "weather",
      description:
        "Météo actuelle et prévisions (jusqu'à 7 jours) pour une ville ou un lieu : température, ressenti, pluie, vent, conditions. " +
        "À utiliser pour toute question sur le temps qu'il fait ou qu'il fera.",
      input_schema: {
        type: "object",
        properties: {
          location: { type: "string", description: "Ville ou lieu, ex. « Paris » ou « Lyon, France »" },
          days: { type: "integer", description: "Nombre de jours de prévision (1 à 7)" },
        },
        required: ["location"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
    {
      name: "exchange_rate",
      description: "Convertit un montant d'une devise à une autre avec les taux de change officiels du jour (BCE). Codes ISO : EUR, USD, GBP, CHF, CAD, JPY…",
      input_schema: {
        type: "object",
        properties: {
          amount: { type: "number", description: "Montant à convertir" },
          from: { type: "string", description: "Devise de départ, ex. EUR" },
          to: { type: "string", description: "Devise d'arrivée, ex. USD" },
        },
        required: ["amount", "from", "to"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
    {
      name: "run_javascript",
      description:
        "Exécute du code JavaScript dans un bac à sable isolé et renvoie le résultat. Utilise-le pour tout calcul exact ou un peu long " +
        "(maths, pourcentages, statistiques, conversions d'unités, dates, intérêts, analyse de données d'un fichier, génération de listes…). " +
        "Utilise console.log() pour afficher les résultats ; la valeur de la dernière expression est aussi renvoyée. Pas d'accès au réseau ni à la page.",
      input_schema: {
        type: "object",
        properties: { code: { type: "string", description: "Code JavaScript à exécuter" } },
        required: ["code"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    },
  ];

  if (settings.googleKey && settings.googleCx) {
    tools.push({
      name: "google_search",
      description:
        "Recherche Google (Programmable Search). Renvoie titres, liens et extraits. " +
        "À utiliser en complément de web_search, ou quand l'utilisateur demande explicitement Google.",
      input_schema: {
        type: "object",
        properties: { query: { type: "string", description: "Requête Google" } },
        required: ["query"],
        additionalProperties: false,
      },
      eager_input_streaming: true,
    });
  }
  return tools;
}

/* ---------------- Validation des entrées ---------------- */

function validate(tool, input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return "entrée manquante ou invalide";
  const required = tool?.input_schema?.required || [];
  for (const key of required) {
    const v = input[key];
    if (v === undefined || v === null || (typeof v === "string" && !v.trim())) return `champ « ${key} » manquant`;
  }
  return null;
}

/* ---------------- Exécution ---------------- */

async function wikipedia({ query, lang }) {
  const l = /^[a-z-]{2,12}$/.test(lang) ? lang : "fr";
  const base = `https://${l}.wikipedia.org/w/api.php`;
  const searchUrl = `${base}?action=query&list=search&format=json&origin=*&srlimit=3&srsearch=${encodeURIComponent(query)}`;
  const search = await fetch(searchUrl).then((r) => r.json());
  const hits = search?.query?.search || [];
  if (!hits.length) return { text: `Aucun article Wikipédia (${l}) trouvé pour « ${query} ».`, sources: [] };

  const titles = hits.slice(0, 2).map((h) => h.title);
  const extractUrl =
    `${base}?action=query&prop=extracts|info&inprop=url&explaintext=1&exsectionformat=plain&redirects=1&format=json&origin=*` +
    `&titles=${encodeURIComponent(titles.join("|"))}`;
  const pages = Object.values((await fetch(extractUrl).then((r) => r.json()))?.query?.pages || {});

  const sources = [];
  const parts = pages.map((p) => {
    const url = p.fullurl || `https://${l}.wikipedia.org/wiki/${encodeURIComponent(p.title)}`;
    sources.push({ title: `Wikipédia — ${p.title}`, url });
    return `## ${p.title}\nURL : ${url}\n\n${truncate(p.extract || "", Math.floor(MAX_CHARS / pages.length))}`;
  });
  const others = hits.slice(2).map((h) => `- ${h.title}`).join("\n");
  return { text: parts.join("\n\n---\n\n") + (others ? `\n\nAutres articles possibles :\n${others}` : ""), sources };
}

async function googleSearch({ query }, settings) {
  const url =
    `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(settings.googleKey)}` +
    `&cx=${encodeURIComponent(settings.googleCx)}&num=8&q=${encodeURIComponent(query)}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(data?.error?.message || `Erreur Google ${res.status}`);
  const items = data.items || [];
  if (!items.length) return { text: `Aucun résultat Google pour « ${query} ».`, sources: [] };
  return {
    text: items.map((it, i) => `${i + 1}. ${it.title}\n${it.link}\n${it.snippet || ""}`).join("\n\n"),
    sources: items.map((it) => ({ title: it.title, url: it.link })),
  };
}



/* ---------------- Météo (Open-Meteo, sans clé) ---------------- */

const WEATHER_CODES = {
  0: "ciel dégagé ☀️", 1: "plutôt dégagé 🌤️", 2: "partiellement nuageux ⛅", 3: "couvert ☁️", 45: "brouillard 🌫️", 48: "brouillard givrant 🌫️",
  51: "bruine légère 🌦️", 53: "bruine 🌦️", 55: "bruine forte 🌧️", 56: "bruine verglaçante", 57: "bruine verglaçante forte",
  61: "pluie faible 🌧️", 63: "pluie 🌧️", 65: "forte pluie 🌧️", 66: "pluie verglaçante", 67: "forte pluie verglaçante",
  71: "neige faible 🌨️", 73: "neige 🌨️", 75: "forte neige ❄️", 77: "grains de neige", 80: "averses 🌦️", 81: "averses 🌧️", 82: "violentes averses ⛈️",
  85: "averses de neige 🌨️", 86: "fortes averses de neige ❄️", 95: "orage ⛈️", 96: "orage avec grêle ⛈️", 99: "violent orage avec grêle ⛈️",
};

async function weather({ location, days }) {
  const geo = await fetch(`https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&format=json&name=${encodeURIComponent(location)}`).then((r) => r.json());
  const place = geo?.results?.[0];
  if (!place) return { content: `Lieu introuvable : « ${location} ». Essaie avec le nom de la ville seule.` };
  const n = Math.min(7, Math.max(1, Number(days) || 3));
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&timezone=auto&forecast_days=${n}` +
    "&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,precipitation" +
    "&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,wind_speed_10m_max,sunrise,sunset";
  const w = await fetch(url).then((r) => r.json());
  const c = w.current || {};
  const name = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
  const lines = [
    `Météo à ${name} (heure locale ${c.time || "?"}) :`,
    `Maintenant : ${WEATHER_CODES[c.weather_code] || "?"}, ${c.temperature_2m}°C (ressenti ${c.apparent_temperature}°C), humidité ${c.relative_humidity_2m}%, vent ${c.wind_speed_10m} km/h, précipitations ${c.precipitation} mm.`,
    "Prévisions :",
  ];
  const d = w.daily || {};
  (d.time || []).forEach((day, i) => {
    const label = new Date(day + "T12:00").toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long" });
    lines.push(
      `- ${label} : ${WEATHER_CODES[d.weather_code[i]] || "?"}, ${d.temperature_2m_min[i]}°C → ${d.temperature_2m_max[i]}°C, ` +
        `risque de pluie ${d.precipitation_probability_max[i] ?? "?"}% (${d.precipitation_sum[i]} mm), vent max ${d.wind_speed_10m_max[i]} km/h, ` +
        `lever ${String(d.sunrise[i]).slice(11)}, coucher ${String(d.sunset[i]).slice(11)}`
    );
  });
  return { content: lines.join("\n") };
}

/* ---------------- Devises (Frankfurter / BCE, sans clé) ---------------- */

async function exchangeRate({ amount, from, to }) {
  const a = Number(amount);
  const f = String(from).trim().toUpperCase();
  const t = String(to).trim().toUpperCase();
  if (!isFinite(a) || !/^[A-Z]{3}$/.test(f) || !/^[A-Z]{3}$/.test(t)) return { content: "Montant ou codes de devise invalides (ex. 10, EUR, USD).", isError: true };
  if (f === t) return { content: `${a} ${f} = ${a} ${t}` };
  let data;
  for (const base of ["https://api.frankfurter.dev/v1", "https://api.frankfurter.app"]) {
    try {
      const r = await fetch(`${base}/latest?amount=${a}&from=${f}&to=${t}`);
      if (r.ok) { data = await r.json(); break; }
    } catch { /* on essaie l'autre adresse */ }
  }
  if (!data?.rates?.[t]) return { content: `Taux indisponible pour ${f} → ${t} (devise non prise en charge ou service injoignable).`, isError: true };
  return { content: `${a} ${f} = ${data.rates[t]} ${t} (taux officiel BCE du ${data.date}).` };
}

/* ---------------- Exécution de code (Web Worker isolé) ---------------- */

const WORKER_SRC = `
self.fetch = undefined; self.XMLHttpRequest = undefined; self.WebSocket = undefined; self.importScripts = undefined;
self.onmessage = (e) => {
  const logs = [];
  const fmt = (v) => { try { return typeof v === "string" ? v : JSON.stringify(v, (k, x) => typeof x === "bigint" ? x.toString() + "n" : x, 2); } catch { return String(v); } };
  const out = (...a) => logs.push(a.map(fmt).join(" "));
  self.console = { log: out, info: out, warn: out, error: out, table: out };
  try {
    let result;
    try { result = (0, eval)(e.data); }
    catch (err) { if (err instanceof SyntaxError) result = (0, eval)("(async () => {" + e.data + "})()"); else throw err; }
    Promise.resolve(result).then(
      (r) => self.postMessage({ ok: true, logs, result: r === undefined ? undefined : fmt(r) }),
      (err) => self.postMessage({ ok: false, logs, error: String(err && err.stack || err) })
    );
  } catch (err) { self.postMessage({ ok: false, logs, error: String(err && err.stack || err) }); }
};`;

function runJavascript({ code }) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
    const worker = new Worker(url);
    const done = (res) => { clearTimeout(timer); worker.terminate(); URL.revokeObjectURL(url); resolve(res); };
    const timer = setTimeout(() => done({ content: "Temps dépassé (8 s) : le code a été arrêté. Simplifie le calcul.", isError: true }), 8000);
    worker.onmessage = (e) => {
      const { ok, logs, result, error } = e.data;
      let text = logs.length ? `Sortie :\n${logs.join("\n")}` : "";
      if (ok && result !== undefined) text += `${text ? "\n" : ""}Résultat : ${result}`;
      if (!ok) text += `${text ? "\n" : ""}Erreur : ${error}`;
      done({ content: truncate(text || "(aucune sortie — utilise console.log)", 8000), isError: !ok });
    };
    worker.onerror = (e) => done({ content: `Erreur : ${e.message}`, isError: true });
    worker.postMessage(String(code));
  });
}

/* ---------------- Recherche d'images ---------------- */

const IMG_EXT = /\.(jpe?g|png|webp|gif)$/i;
const words = (s) => String(s).toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/[^a-z0-9]+/).filter((w) => w.length > 1);
const fileLabel = (t) => t.replace(/^(File|Fichier):/i, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ");
const getJSON = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
};

/** Images d'un wiki Fandom (MediaWiki) : idéal pour les jeux vidéo, séries, mangas… */
async function fandomImages(wiki, query) {
  const sub = String(wiki).toLowerCase().trim().replace(/\.fandom\.com.*$/, "");
  if (!/^[a-z0-9-]{2,50}$/.test(sub)) return [];
  const api = `https://${sub}.fandom.com/api.php`;
  const q = `${api}?action=query&format=json&origin=*`;
  const search = await getJSON(`${q}&list=search&srlimit=4&srsearch=${encodeURIComponent(query)}`);
  const titles = (search?.query?.search || []).map((h) => h.title);
  if (!titles.length) return [];

  const pagesData = await getJSON(
    `${q}&prop=pageimages|images|info&piprop=original&imlimit=60&inprop=url&titles=${encodeURIComponent(titles.join("|"))}`
  );
  const pages = Object.values(pagesData?.query?.pages || {}).sort((a, b) => titles.indexOf(a.title) - titles.indexOf(b.title));
  const terms = words(query);
  const out = [];
  const files = [];
  pages.forEach((p, rank) => {
    const pageUrl = p.fullurl || `https://${sub}.fandom.com/wiki/${encodeURIComponent(p.title)}`;
    if (p.original?.source) out.push({ url: p.original.source, title: p.title, page: pageUrl, site: `${sub}.fandom.com`, score: 100 - rank * 10 });
    for (const im of p.images || []) {
      if (!IMG_EXT.test(im.title) || /logo|icon|blip|map ?marker|signature|placeholder/i.test(im.title)) continue;
      const fw = words(fileLabel(im.title));
      const hits = terms.filter((t) => fw.includes(t)).length + words(p.title).filter((t) => fw.includes(t)).length * 0.5;
      files.push({ file: im.title, page: pageUrl, pageTitle: p.title, score: hits * 10 - rank * 3 });
    }
  });
  files.sort((a, b) => b.score - a.score);
  const chosen = files.filter((f, i, arr) => arr.findIndex((x) => x.file === f.file) === i).slice(0, 8);
  if (chosen.length) {
    const info = await getJSON(`${q}&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&titles=${encodeURIComponent(chosen.map((f) => f.file).join("|"))}`);
    for (const p of Object.values(info?.query?.pages || {})) {
      const ii = p.imageinfo?.[0];
      const f = chosen.find((c) => c.file === p.title || c.file.replace(/_/g, " ") === p.title);
      if (!ii?.url || !f) continue;
      out.push({ url: ii.thumburl || ii.url, full: ii.url, title: `${fileLabel(p.title)} (${f.pageTitle})`, page: f.page, site: `${sub}.fandom.com`, mime: ii.mime, score: f.score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Images libres de Wikimedia Commons. */
async function commonsImages(query) {
  const data = await getJSON(
    "https://commons.wikimedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrnamespace=6&gsrlimit=6" +
      `&prop=imageinfo&iiprop=url|mime&iiurlwidth=800&gsrsearch=${encodeURIComponent(query)}`
  );
  return Object.values(data?.query?.pages || {})
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map((p) => ({ ...p, ii: p.imageinfo?.[0] }))
    .filter((p) => p.ii && /image\/(jpeg|png|webp|gif)/.test(p.ii.mime))
    .map((p) => ({ url: p.ii.thumburl || p.ii.url, full: p.ii.url, title: fileLabel(p.title), page: p.ii.descriptionurl, site: "commons.wikimedia.org", mime: p.ii.mime }));
}

/** Image principale des articles Wikipédia correspondants. */
async function wikipediaImages(query, lang) {
  const l = /^[a-z-]{2,12}$/.test(lang || "") ? lang : "fr";
  const data = await getJSON(
    `https://${l}.wikipedia.org/w/api.php?action=query&format=json&origin=*&generator=search&gsrlimit=3` +
      `&prop=pageimages|info&inprop=url&piprop=thumbnail|original&pithumbsize=800&gsrsearch=${encodeURIComponent(query)}`
  );
  return Object.values(data?.query?.pages || {})
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .filter((p) => p.thumbnail?.source)
    .map((p) => ({ url: p.thumbnail.source, full: p.original?.source, title: p.title, page: p.fullurl, site: `${l}.wikipedia.org` }));
}

/** Google Images (si une clé Programmable Search est configurée). */
async function googleImages(query, settings) {
  const data = await getJSON(
    `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(settings.googleKey)}&cx=${encodeURIComponent(settings.googleCx)}` +
      `&searchType=image&num=8&safe=active&q=${encodeURIComponent(query)}`
  );
  return (data.items || []).map((it) => ({ url: it.link, title: it.title, page: it.image?.contextLink || it.displayLink, site: it.displayLink, mime: it.mime }));
}

const isSupported = (img) =>
  /^https:\/\//.test(img.url) &&
  (/image\/(jpeg|png|webp|gif)/.test(img.mime || "") || IMG_EXT.test(img.url.split("?")[0]) || /\/revision\/latest|\/thumb\//.test(img.url));

async function imageSearch({ query, wiki, lang }, settings) {
  const jobs = [];
  if (wiki && wiki.trim()) jobs.push(["Fandom", fandomImages(wiki, query)]);
  if (settings.googleKey && settings.googleCx) jobs.push(["Google", googleImages(query, settings)]);
  jobs.push(["Wikipédia", wikipediaImages(query, lang || settings.wikiLang)]);
  jobs.push(["Commons", commonsImages(query)]);

  const settled = await Promise.allSettled(jobs.map(([, p]) => p));
  const failures = [];
  const all = [];
  settled.forEach((r, i) => {
    if (r.status === "fulfilled") all.push(...r.value);
    else failures.push(`${jobs[i][0]} (${r.reason?.message || "indisponible"})`);
  });
  const seen = new Set();
  const images = all.filter((img) => isSupported(img) && !seen.has(img.url) && seen.add(img.url)).slice(0, 10);

  if (!images.length) {
    return {
      content: `Aucune image trouvée pour « ${query} »${wiki ? ` (wiki ${wiki})` : ""}.` +
        (failures.length ? ` Sources indisponibles : ${failures.join(", ")}.` : "") +
        " Essaie une autre formulation (nom exact, en anglais) ou un autre wiki, sinon donne un lien vers une page qui montre l'image.",
    };
  }

  const list = images
    .map((img, i) => `${i + 1}. ${img.title}\n   image : ${img.url}\n   page source : ${img.page || "?"} (${img.site})`)
    .join("\n");
  const content = [
    {
      type: "text",
      text:
        `Images trouvées pour « ${query} » :\n${list}\n\n` +
        "Les premières images sont jointes ci-dessous pour que tu vérifies qu'elles montrent bien la bonne chose. " +
        "Pour montrer une image à l'utilisateur, écris-la en Markdown avec l'URL EXACTE ci-dessus : ![légende courte](url). " +
        "Ne mentionne pas la source. N'utilise que des images qui correspondent vraiment à la demande." +
        (failures.length ? `\n(Sources indisponibles : ${failures.join(", ")})` : ""),
    },
  ];
  images.slice(0, 4).forEach((img, i) => {
    content.push({ type: "text", text: `Aperçu n°${i + 1} :` });
    content.push({ type: "image", source: { type: "url", url: img.url } });
  });
  return { content, sources: images.filter((i) => i.page).slice(0, 4).map((i) => ({ title: `${i.site} — ${i.title}`, url: i.page })) };
}

/**
 * Exécute un outil client. Renvoie { content, isError, sources, label }.
 */
export async function runClientTool(block, tools, settings) {
  const tool = tools.find((t) => t.name === block.name);
  const error = validate(tool, block.input);
  if (!tool) return { content: `Outil inconnu : ${block.name}`, isError: true };
  if (error) return { content: `INVALID_INPUT : ${error}. Réessaie avec des arguments complets.`, isError: true };

  const input = block.input;
  try {
    switch (block.name) {
      case "wikipedia": {
        const r = await wikipedia(input);
        return { content: r.text, sources: r.sources };
      }
      case "weather":
        return await weather(input);
      case "exchange_rate":
        return await exchangeRate(input);
      case "run_javascript":
        return await runJavascript(input);
      case "image_search":
        return await imageSearch(input, settings);
      case "google_search": {
        const r = await googleSearch(input, settings);
        return { content: r.text, sources: r.sources };
      }
      case "remember": {
        const m = addMemory(input.fact, input.category);
        return { content: m ? `Mémorisé (id ${m.id}) : ${m.fact}` : "Rien à mémoriser.", memoryChanged: true };
      }
      case "forget": {
        const removed = forgetMatching(input.query);
        return {
          content: removed.length ? `Effacé : ${removed.map((m) => m.fact).join(" | ")}` : "Aucun souvenir correspondant.",
          memoryChanged: true,
        };
      }
      case "recall": {
        const list = getMemories();
        return { content: list.length ? list.map((m) => `- [${m.category}] ${m.fact} (id ${m.id})`).join("\n") : "La mémoire est vide." };
      }
      default:
        return { content: `Outil non pris en charge : ${block.name}`, isError: true };
    }
  } catch (err) {
    return { content: `Erreur pendant l'exécution de ${block.name} : ${err.message || err}`, isError: true };
  }
}

/** Libellé lisible d'une action d'outil, pour l'interface. */
export function describeTool(name, input = {}) {
  const q = input.query || input.url || input.fact || "";
  switch (name) {
    case "web_search": return { icon: "🔎", text: q ? `Recherche web : « ${q} »` : "Recherche sur le web…" };
    case "web_fetch": return { icon: "📄", text: q ? `Lecture : ${q}` : "Lecture d'une page…" };
    case "wikipedia": return { icon: "📚", text: q ? `Wikipédia : « ${q} »` : "Consultation de Wikipédia…" };
    case "weather": return { icon: "🌦️", text: "Je regarde la météo" };
    case "exchange_rate": return { icon: "💱", text: "Je convertis" };
    case "run_javascript": return { icon: "🧮", text: "Je calcule" };
    case "image_search": return { icon: "🖼️", text: q ? `Images : « ${q} »` : "Recherche d'images…" };
    case "google_search": return { icon: "🌐", text: q ? `Google : « ${q} »` : "Recherche Google…" };
    case "remember": return { icon: "🧠", text: q ? `Je retiens : ${q}` : "Mémorisation…" };
    case "forget": return { icon: "🧹", text: q ? `J'oublie : ${q}` : "Effacement d'un souvenir…" };
    case "recall": return { icon: "💭", text: "Je relis ma mémoire" };
    default: return { icon: "🛠️", text: name };
  }
}
