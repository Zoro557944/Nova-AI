// Outils de Nova.
// - Outils serveur (exécutés chez Anthropic) : recherche web et lecture de pages.
// - Outils client (exécutés ici, dans le navigateur) : Wikipédia, Google, mémoire.

import { addMemory, forgetMatching, getMemories } from "./store.js";

const MAX_CHARS = 9000;

const truncate = (s, n = MAX_CHARS) => (s.length > n ? s.slice(0, n) + "\n…[texte tronqué]" : s);

/* ---------------- Définitions envoyées à l'API ---------------- */

export function buildTools(settings) {
  const tools = [
    { type: "web_search_20260318", name: "web_search", max_uses: 6 },
    { type: "web_fetch_20260318", name: "web_fetch", max_uses: 4 },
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
    if (typeof input[key] !== "string" || !input[key].trim()) return `champ « ${key} » manquant`;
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
    case "image_search": return { icon: "🖼️", text: q ? `Images : « ${q} »` : "Recherche d'images…" };
    case "google_search": return { icon: "🌐", text: q ? `Google : « ${q} »` : "Recherche Google…" };
    case "remember": return { icon: "🧠", text: q ? `Je retiens : ${q}` : "Mémorisation…" };
    case "forget": return { icon: "🧹", text: q ? `J'oublie : ${q}` : "Effacement d'un souvenir…" };
    case "recall": return { icon: "💭", text: "Je relis ma mémoire" };
    default: return { icon: "🛠️", text: name };
  }
}
