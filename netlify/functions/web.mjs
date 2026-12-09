// Fonction Netlify : lit une page web (recherche Google, DuckDuckGo, article…) pour Nova.
// Appel : /.netlify/functions/web?url=https://...
// Sécurité : http(s) uniquement, pas d'adresses internes, taille et durée limitées, texte/HTML seulement.

import { lookup } from "node:dns/promises";
import net from "node:net";

const MAX_BYTES = 2_000_000;
const TIMEOUT_MS = 12_000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

function isPrivate(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  const v = ip.toLowerCase();
  return v === "::1" || v === "::" || v.startsWith("fc") || v.startsWith("fd") || v.startsWith("fe80") || v.startsWith("::ffff:");
}

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });

export default async (req) => {
  const target = new URL(req.url).searchParams.get("url");
  let url;
  try {
    url = new URL(target);
  } catch {
    return json(400, { error: "URL invalide" });
  }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) return json(400, { error: "Seules les adresses http(s) publiques sont autorisées" });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Redirections suivies à la main pour vérifier chaque adresse (pas d'accès au réseau interne).
    let res;
    for (let hop = 0; ; hop++) {
      if (!/^https?:$/.test(url.protocol)) return json(400, { error: "Redirection non autorisée" });
      let address;
      try {
        ({ address } = await lookup(url.hostname));
      } catch {
        return json(502, { error: "Site introuvable" });
      }
      if (isPrivate(address)) return json(403, { error: "Adresse non autorisée" });
      res = await fetch(url, {
        redirect: "manual",
        signal: controller.signal,
        headers: { "user-agent": UA, "accept-language": "fr-FR,fr;q=0.9,en;q=0.8", accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5" },
      });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        if (hop >= 5) return json(508, { error: "Trop de redirections" });
        url = new URL(loc, url);
        continue;
      }
      break;
    }
    const type = res.headers.get("content-type") || "";
    if (!/text|html|json|xml/.test(type)) return json(415, { error: `Type de contenu non pris en charge : ${type}` });

    // Lecture limitée en taille
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      chunks.push(value);
      if (size > MAX_BYTES) { await reader.cancel(); break; }
    }
    const body = new TextDecoder().decode(Buffer.concat(chunks.map((c) => Buffer.from(c))));
    return new Response(body, {
      status: res.status,
      headers: { "content-type": type.includes("charset") ? type : `${type}; charset=utf-8`, "cache-control": "public, max-age=300" },
    });
  } catch (err) {
    return json(504, { error: err.name === "AbortError" ? "Le site a mis trop de temps à répondre" : "Lecture impossible" });
  } finally {
    clearTimeout(timer);
  }
};
