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
    case "google_search": return { icon: "🌐", text: q ? `Google : « ${q} »` : "Recherche Google…" };
    case "remember": return { icon: "🧠", text: q ? `Je retiens : ${q}` : "Mémorisation…" };
    case "forget": return { icon: "🧹", text: q ? `J'oublie : ${q}` : "Effacement d'un souvenir…" };
    case "recall": return { icon: "💭", text: "Je relis ma mémoire" };
    default: return { icon: "🛠️", text: name };
  }
}
