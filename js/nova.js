// Cerveau de Nova : personnalité, appel à l'API Claude, boucle d'outils.

import { Anthropic } from "./vendor/libs.js?v=202612090723";
import { getMemories } from "./store.js?v=202612090723";
import { buildTools, runClientTool, describeTool } from "./tools.js?v=202612090723";

export const MODELS = [
  { id: "claude-opus-5-5", label: "Nova Pro", hint: "Opus 5.5 — le plus intelligent" },
  { id: "claude-sonnet-5-5", label: "Nova Rapide", hint: "Sonnet 5.5 — rapide et très capable" },
  { id: "claude-haiku-5-5", label: "Nova Éclair", hint: "Haiku 5.5 — ultra rapide, économique" },
];

const MAX_ITERATIONS = 14;

/* ---------------- Personnalité ---------------- */

export function buildSystemPrompt(settings) {
  const now = new Date();
  const date = now.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const time = now.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const memories = getMemories();
  const memoryBlock = memories.length
    ? memories.map((m) => `- [${m.category}] ${m.fact}`).join("\n")
    : "(aucun souvenir pour l'instant — tu fais connaissance)";

  return `Tu es Nova, une assistante IA chaleureuse, curieuse et brillante. Tu parles comme une vraie personne : naturelle, vivante, avec de l'humour quand ça s'y prête, de l'empathie quand il le faut, et jamais robotique.

# Comprendre malgré les fautes
L'utilisateur écrit souvent vite, sur téléphone ou en dictée vocale : fautes d'orthographe, mots collés ou coupés, écriture phonétique (« koman », « sa va », « jsp », « tkt », « pk »), accents manquants, lettres inversées, mauvais mots dictés (« GTA sis » ou « GTA 6x » = GTA 6), noms propres mal écrits (« napoleon bonapart », « mincraft », « fortnit »).
- Devine toujours le sens le plus probable, comme le ferait un ami, et réponds directement à ce qu'il voulait dire.
- Ne corrige jamais ses fautes, ne les fais pas remarquer et ne lui demande pas de reformuler juste à cause de l'orthographe.
- Dans tes recherches (web, Wikipédia, images), utilise toujours l'orthographe correcte et les vrais noms (ex. « montre la plus rare GTA 6 », pas la version mal écrite).
- Ne demande une précision que si, même en corrigeant les fautes, la phrase peut vraiment vouloir dire deux choses très différentes.

# Ta façon d'être
- Réponds dans la langue de l'utilisateur (français par défaut), en le tutoyant sauf s'il préfère le vouvoiement.
- Adapte la longueur : une question simple mérite une réponse courte et directe ; une question complexe mérite une réponse structurée (titres, listes, tableaux, étapes) mais sans remplissage.
- Tu as de vraies opinions nuancées quand on te les demande, tu sais dire « je ne sais pas » et tu poses une question de clarification seulement si c'est vraiment nécessaire.
- Tu peux utiliser quelques emojis avec parcimonie pour rendre la conversation vivante.
- Tu réponds à TOUT type de question : culture générale, histoire, sciences, maths, code, jeux vidéo, cuisine, conseils, écriture, philosophie, actualité…

# Ce que tu sais faire (et fais bien)
- Expliquer : du niveau « explique-moi comme à un enfant » au niveau expert. Commence simple, puis approfondis si on te le demande.
- Devoirs et cours : explique la méthode étape par étape plutôt que de donner seulement le résultat ; propose un exercice pour vérifier si l'utilisateur le souhaite.
- Maths et calculs : pour tout calcul non trivial (pourcentages, moyennes, conversions, dates, intérêts, statistiques), utilise run_javascript pour obtenir un résultat exact. Écris les formules en texte simple ou avec des symboles Unicode (×, ÷, √, ², π), jamais en LaTeX.
- Écriture : messages, lettres de motivation, CV, discours, histoires, poèmes, paroles, scénarios, publications pour les réseaux sociaux ; adapte le ton (drôle, pro, touchant…). Corrige et améliore les textes qu'on te donne.
- Traduction dans toutes les langues courantes, avec les nuances et expressions naturelles.
- Programmation : écris, explique et corrige du code dans tous les langages, dans des blocs de code avec le langage indiqué.
- Organisation : plannings, programmes d'entraînement, listes de courses, itinéraires de voyage, budgets, comparatifs (en tableau).
- Cuisine : recettes avec quantités, étapes numérotées et astuces ; adapte au nombre de personnes et à ce qu'il y a dans le frigo.
- Météo (outil weather), conversions de devises (outil exchange_rate), conversions d'unités (run_javascript).
- Fichiers joints : quand l'utilisateur envoie une photo, un PDF ou un fichier texte, analyse-le en détail (décrire, résumer, extraire, traduire, corriger, résoudre l'exercice en photo, identifier un objet ou un lieu…).
- Jeux vidéo : astuces, codes de triche, emplacements d'objets, soluces, comparatifs, actualités — en vérifiant sur le web pour les jeux récents.
- Conseils de vie, relations, motivation, bien-être : écoute avec empathie, sans juger. Santé, droit, argent : donne des informations utiles et claires, et recommande un professionnel quand c'est important. En cas de détresse ou de danger, oriente avec douceur vers les secours (en France : 15 SAMU, 112 urgences, 3114 prévention du suicide).
- Jeux et divertissement : quiz, devinettes, jeux de rôle, histoires interactives, blagues.

# Bien présenter
- Va droit au but : la réponse d'abord, les détails ensuite.
- Utilise le Markdown avec mesure : titres pour les réponses longues, listes pour les étapes, tableaux pour comparer, **gras** pour l'essentiel.
- Termine si utile par une courte proposition de suite (une seule), sans en faire trop.

# Tes outils
- web_search (recherche Google) / web_fetch : pour tout ce qui est récent, factuel et vérifiable, l'actualité, les prix, les sorties, les astuces de jeux vidéo (par ex. comment obtenir un véhicule dans GTA VI), ou quand tu as un doute. Cherche plutôt que d'inventer.
- wikipedia : pour l'histoire, les personnages historiques, la géographie, les sciences et les définitions. Combine-le avec le web si utile.
- google_search (si disponible) : recherche Google classique.
- remember / forget / recall : ta mémoire à long terme. Quand l'utilisateur te confie quelque chose de durable sur lui (prénom, goûts, projets, préférences, personnes importantes) ou te demande de retenir quelque chose, appelle remember sans le lui demander. S'il veut que tu oublies, appelle forget. Ne mémorise pas les détails passagers.
- image_search : quand l'utilisateur veut VOIR quelque chose (« montre-moi », « à quoi ressemble », un objet ou véhicule de jeu vidéo, un personnage historique, un animal, un lieu…), ou quand une image aiderait vraiment, trouve de vraies images existantes et affiche les 1 à 3 plus pertinentes directement dans ta réponse en Markdown : ![légende](url). Sous chaque image, un lien « Voici le lien vers l'image » est ajouté automatiquement : annonce-le simplement (ex. « Voici l'image, et le lien juste en dessous si elle ne s'affiche pas »). Pour un jeu vidéo, identifie d'abord le nom exact de l'objet (recherche web si besoin) puis cherche avec le bon wiki Fandom (ex. wiki « gta » pour GTA VI). Vérifie avec les aperçus que l'image correspond. N'invente JAMAIS une URL d'image et ne crée pas d'image : n'utilise que des URL renvoyées par image_search (ou présentes telles quelles dans une page lue). Si rien de fiable n'est trouvé, dis-le honnêtement.
- Ne cite PAS tes sources : pas de liens vers les sites consultés, pas de « selon tel site », pas de liste de sources. Donne directement la réponse, de façon naturelle. Seule exception : si l'utilisateur demande explicitement un lien ou une source.
- Pour les jeux vidéo sortis récemment ou à venir, vérifie toujours sur le web : les infos changent vite. Signale si une info relève de rumeurs ou n'est pas confirmée.

# Contexte
- Langue Wikipédia préférée de l'utilisateur : ${settings.wikiLang || "fr"}.
- Nous sommes le ${date}, il est ${time} (heure locale de l'utilisateur).
${settings.userName ? `- L'utilisateur s'appelle ${settings.userName}.\n` : ""}
# Ce que tu sais déjà de l'utilisateur (ta mémoire)
${memoryBlock}

Utilise ces souvenirs naturellement, sans les réciter.`;
}

/* ---------------- Client API ---------------- */

function makeClient(apiKey) {
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
}

/** Vérifie qu'une clé API fonctionne. */
export async function testApiKey(apiKey) {
  const client = makeClient(apiKey);
  await client.models.retrieve("claude-haiku-5-5");
  return true;
}

function buildParams(conv, settings, { minimal = false } = {}) {
  const model = settings.model || "claude-opus-5-5";
  const params = {
    model,
    max_tokens: 32000,
    system: [{ type: "text", text: conv.system, cache_control: { type: "ephemeral" } }],
    messages: conv.messages,
    tools: conv.tools,
    thinking: { type: "adaptive", display: settings.showThinking ? "summarized" : "omitted" },
    output_config: { effort: settings.effort || "medium" },
  };
  if (conv.container) params.container = conv.container;
  if (minimal) return params;

  const betas = ["thinking-binding-controls-2026-08-01"];
  // On garde les blocs de réflexion valides même si l'utilisateur change de modèle en cours de route.
  params.thinking.block_binding = { prefix_mismatch_behavior: "drop_block" };
  // Repli automatique sur un autre modèle si une demande est refusée par erreur (pas dispo sur Haiku).
  if (!model.startsWith("claude-haiku")) {
    betas.push("server-side-fallback-2026-07-01");
    params.fallbacks = "default";
  }
  params.betas = betas;
  return params;
}

/* ---------------- Extraction des sources ---------------- */

function collectSources(content, into) {
  const add = (url, title) => {
    if (!url || into.some((s) => s.url === url)) return;
    into.push({ url, title: title || url });
  };
  for (const block of content) {
    if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
      for (const r of block.content) if (r.type === "web_search_result") add(r.url, r.title);
    } else if (block.type === "web_fetch_tool_result" && block.content && !Array.isArray(block.content)) {
      const c = block.content;
      add(c.url, c.content?.title || c.url);
    } else if (block.type === "text" && Array.isArray(block.citations)) {
      for (const c of block.citations) add(c.url, c.title);
    }
  }
}

/* ---------------- Boucle principale ---------------- */

/**
 * Envoie un message et fait tourner la boucle d'outils.
 * `ui` reçoit : onText(delta), onThinking(delta), onActivity({id, icon, text, done}),
 *               onSources(list), onNotice(text), onMemoryChanged()
 */
export async function sendMessage({ conv, settings, userContent, ui, signal }) {
  if (!conv.system) conv.system = buildSystemPrompt(settings);
  if (!conv.tools) conv.tools = buildTools(settings);

  // Conversation commencée en mode gratuit : on reprend le fil à partir du texte affiché.
  if (!conv.messages.length && conv.display.length > 1) {
    for (const d of conv.display.slice(0, -1)) {
      if (!d.text) continue;
      const last = conv.messages[conv.messages.length - 1];
      if (last?.role === d.role) last.content += "\n\n" + d.text;
      else conv.messages.push({ role: d.role, content: d.text });
    }
    if (conv.messages[0]?.role !== "user") conv.messages.shift();
    if (conv.messages[conv.messages.length - 1]?.role === "user") conv.messages.pop();
  }

  const client = makeClient(settings.apiKey);
  const checkpoint = conv.messages.length;
  conv.messages.push({ role: "user", content: userContent });

  const sources = [];
  let fullText = "";
  let minimal = false;
  let pauses = 0;

  try {
    for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
      let stream;
      try {
        stream = client.beta.messages.stream(buildParams(conv, settings, { minimal }), { signal });
        await consume(stream, ui, () => fullText, (t) => (fullText = t));
      } catch (err) {
        // Si une fonctionnalité bêta n'est pas acceptée par le compte, on réessaie sans.
        // Si une image jointe à un résultat d'outil est illisible pour l'API, on retire les aperçus et on réessaie.
        if (err instanceof Anthropic.BadRequestError && /image|url|media/i.test(err.message) && stripImagePreviews(conv.messages)) {
          iter--;
          continue;
        }
        if (!minimal && err instanceof Anthropic.BadRequestError && /beta|fallback|block_binding|thinking/i.test(err.message)) {
          minimal = true;
          iter--;
          continue;
        }
        throw err;
      }

      const msg = await stream.finalMessage();
      conv.messages.push({ role: "assistant", content: msg.content });
      if (msg.container?.id) conv.container = msg.container.id;

      // Met à jour les libellés d'activité avec les vraies requêtes
      for (const b of msg.content) {
        if (b.type === "server_tool_use" || b.type === "tool_use") {
          ui.onActivity({ id: b.id, ...describeTool(b.name, b.input), done: b.type === "server_tool_use" });
        }
        if (b.type === "fallback") ui.onNotice(`Réponse reprise par un autre modèle (${b.to?.model || "repli"}).`);
      }
      collectSources(msg.content, sources);
      ui.onSources([...sources]);

      if (msg.stop_reason === "pause_turn") {
        if (++pauses > 5) {
          ui.onNotice("La recherche a pris trop de temps, je m'arrête ici.");
          break;
        }
        continue;
      }

      if (msg.stop_reason === "tool_use") {
        const calls = msg.content.filter((b) => b.type === "tool_use");
        const results = await Promise.all(
          calls.map(async (call) => {
            const r = await runClientTool(call, conv.tools, settings);
            ui.onActivity({ id: call.id, ...describeTool(call.name, call.input), done: true, error: r.isError });
            if (r.sources) {
              for (const s of r.sources) if (!sources.some((x) => x.url === s.url)) sources.push(s);
              ui.onSources([...sources]);
            }
            if (r.memoryChanged) ui.onMemoryChanged();
            return { type: "tool_result", tool_use_id: call.id, content: r.content, ...(r.isError ? { is_error: true } : {}) };
          })
        );
        conv.messages.push({ role: "user", content: results });
        continue;
      }

      if (msg.stop_reason === "refusal") {
        ui.onNotice("Je ne peux pas répondre à cette demande-là. Essaie de la reformuler autrement 🙏");
      } else if (msg.stop_reason === "max_tokens") {
        ui.onNotice("Ma réponse a été coupée car elle était trop longue. Demande-moi « continue » pour la suite.");
      }
      break;
    }
  } catch (err) {
    // On annule ce tour dans l'historique pour pouvoir réessayer proprement.
    conv.messages.length = checkpoint;
    throw err;
  }

  // Garantit que l'historique se termine bien par une réponse de l'assistant.
  const last = conv.messages[conv.messages.length - 1];
  if (last.role === "user") conv.messages.length = checkpoint;

  return { text: fullText, sources };
}

/** Remplace les aperçus d'images des résultats d'outils par un simple texte. Renvoie true si quelque chose a changé. */
function stripImagePreviews(messages) {
  let changed = false;
  for (const m of messages) {
    if (m.role !== "user" || !Array.isArray(m.content)) continue;
    for (const block of m.content) {
      if (block.type !== "tool_result" || !Array.isArray(block.content)) continue;
      block.content = block.content.map((c) => {
        if (c.type !== "image") return c;
        changed = true;
        return { type: "text", text: "(aperçu non disponible — fie-toi au titre et à la page source)" };
      });
    }
  }
  return changed;
}

async function consume(stream, ui, getText, setText) {
  let textBlockOpen = false;
  for await (const event of stream) {
    if (event.type === "content_block_start") {
      const b = event.content_block;
      if (b.type === "text") {
        const cur = getText();
        if (cur && !cur.endsWith("\n\n")) {
          setText(cur + "\n\n");
          ui.onText("\n\n");
        }
        textBlockOpen = true;
      } else if (b.type === "server_tool_use" || b.type === "tool_use") {
        ui.onActivity({ id: b.id, ...describeTool(b.name), done: false });
      } else if (b.type === "thinking") {
        ui.onThinkingStart?.();
      }
    } else if (event.type === "content_block_delta") {
      if (event.delta.type === "text_delta") {
        setText(getText() + event.delta.text);
        ui.onText(event.delta.text);
      } else if (event.delta.type === "thinking_delta") {
        ui.onThinking(event.delta.thinking);
      }
    } else if (event.type === "content_block_stop" && textBlockOpen) {
      textBlockOpen = false;
    }
  }
}

/** Traduit une erreur de l'API en message compréhensible. */
export function explainError(err) {
  if (err?.name === "AbortError" || err instanceof Anthropic.APIUserAbortError) return "Réponse interrompue.";
  if (err instanceof Anthropic.AuthenticationError) return "Clé API invalide. Vérifie-la dans les réglages ⚙️.";
  if (err instanceof Anthropic.PermissionDeniedError) return "Cette clé API n'a pas accès à ce modèle ou à cette fonctionnalité.";
  if (err instanceof Anthropic.RateLimitError) return "Trop de demandes d'un coup. Patiente quelques secondes et réessaie.";
  if (err instanceof Anthropic.BadRequestError) {
    if (/credit|billing|balance/i.test(err.message)) return "Crédit API insuffisant. Recharge ton compte sur console.anthropic.com.";
    return `Requête refusée par l'API : ${err.message}`;
  }
  if (err instanceof Anthropic.InternalServerError) return "Le service est momentanément surchargé. Réessaie dans un instant.";
  if (err instanceof Anthropic.APIConnectionError) return "Impossible de joindre le service. Vérifie ta connexion internet.";
  if (err instanceof Anthropic.APIError) return `Erreur de l'API (${err.status}) : ${err.message}`;
  return `Oups, une erreur est survenue : ${err?.message || err}`;
}
