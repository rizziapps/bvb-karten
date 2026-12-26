// bvb-karten — Cloudflare Worker: Heimspiele, wer geht, Ticket-Links, Spielplan-Abgleich, Mitteilungen.
// Einrichten: worker/ANLEITUNG.md. Braucht eine D1-Datenbank mit Binding `DB` und einen stündlichen Cron, sonst nichts.
// Alle Anfragen: POST /api/<was>, Körper JSON als Text (keine CORS-Vorabfrage), Schlüssel des Geräts im Körper (`token`).
// Rollen: "alles" (Besitzer) und "mit" (Mitmachen: sieht und ändert Spiele und Personen, aber keine Links und Kontakte).

export const FASSUNG = "2026-12-26 b";
const VEREIN = "Borussia Dortmund";
const QUELLE = "https://api.openligadb.de/getmatchdata/";
const EINLADUNG_MS = 48 * 3600e3;
const VORLAUF_TAGE = 28;          // so früh erinnern, wenn noch niemand eingeteilt ist
const LINKS_TAGE = 3;             // so lange nach dem Spiel bleiben Ticket-Links gespeichert
const PUSH_DIENST = /^https:\/\/([a-z0-9-]+\.)*(push\.apple\.com|fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com)\//;
const PUSH_ABSENDER = "https://rizziapps.github.io/bvb-karten/";

// ---------- Hilfen ----------
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const verbinden = (...t) => { const r = new Uint8Array(t.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of t) { r.set(x, o); o += x.length; } return r; };
const zufall = n => b64u(crypto.getRandomValues(new Uint8Array(n)));
const sha = async text => b64u(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
const CODE_ZEICHEN = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // ohne Verwechsler
const neuerCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => CODE_ZEICHEN[b % CODE_ZEICHEN.length]).join("");
class Fehler extends Error { constructor(code, status = 400) { super(code); this.code = code; this.status = status; } }
const antwort = (obj, status = 200) => new Response(JSON.stringify(obj), { status, headers: {
  "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type", "access-control-allow-methods": "GET, POST, OPTIONS" } });

// ---------- Datenbank ----------
const TABELLEN = [
  "CREATE TABLE IF NOT EXISTS dinge (art TEXT NOT NULL, id TEXT NOT NULL, daten TEXT NOT NULL, PRIMARY KEY (art, id))",
  "CREATE TABLE IF NOT EXISTS geraete (hash TEXT PRIMARY KEY, id TEXT NOT NULL, name TEXT NOT NULL, rolle TEXT NOT NULL, seit INTEGER NOT NULL, zuletzt INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, rolle TEXT NOT NULL, bis INTEGER NOT NULL)",
  "CREATE TABLE IF NOT EXISTS abos (endpoint TEXT PRIMARY KEY, geraet TEXT NOT NULL, abo TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS push_schluessel (id INTEGER PRIMARY KEY, privat TEXT NOT NULL, oeffentlich TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS gemeldet (schluessel TEXT PRIMARY KEY, am INTEGER NOT NULL)",
];
const bereit = new WeakSet();
async function schema(db) { if (bereit.has(db)) return; for (const t of TABELLEN) await db.prepare(t).run(); bereit.add(db); }
async function alle(db, art) {
  const r = await db.prepare("SELECT id, daten FROM dinge WHERE art = ?1").bind(art).all();
  return r.results.map(x => ({ ...JSON.parse(x.daten), id: x.id }));
}
const setzen = (db, art, id, daten) => db.prepare("INSERT INTO dinge (art, id, daten) VALUES (?1, ?2, ?3) ON CONFLICT (art, id) DO UPDATE SET daten = excluded.daten").bind(art, id, JSON.stringify(daten)).run();
// Nur die genannten Felder ändern, in einem Schritt (zwei Handys gleichzeitig überschreiben sich nicht)
const aendern = (db, art, id, felder) => db.prepare("UPDATE dinge SET daten = json_patch(daten, ?3) WHERE art = ?1 AND id = ?2").bind(art, id, JSON.stringify(felder)).run();
const weg = (db, art, id) => db.prepare("DELETE FROM dinge WHERE art = ?1 AND id = ?2").bind(art, id).run();
const merken = async (db, s, jetzt) => !!(await db.prepare("INSERT OR IGNORE INTO gemeldet (schluessel, am) VALUES (?1, ?2)").bind(s, jetzt).run()).meta.changes;

// Was die App schreiben darf. Alles andere wird abgelehnt.
const TXT = n => v => typeof v === "string" && v.length <= n, BOOL = v => typeof v === "boolean";
const FELDER = {
  games: { opp: v => TXT(40)(v) && !!v.trim(), comp: TXT(40), date: v => /^\d{4}-\d\d-\d\d$/.test(v), time: v => v === "" || /^\d\d:\d\d$/.test(v), fixed: BOOL, note: TXT(200), moved: TXT(200), who: v => v === null || TXT(40)(v), paid: BOOL, sent: BOOL, src: v => v && typeof v === "object" && JSON.stringify(v).length < 200 },
  people: { name: v => TXT(40)(v) && !!v.trim(), self: BOOL, order: v => typeof v === "number" },
  contacts: { phone: TXT(40), mail: TXT(100) },
  links: { urls: TXT(4000) },
  fanclubs: { paid: v => Array.isArray(v) && v.length <= 60 && v.every(d => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d)) }, // Tage, an denen der Beitrag bezahlt wurde
};
const NUR_ALLES = new Set(["contacts", "links", "fanclubs"]);
function pruefen(art, id, felder, geraet) {
  if (!FELDER[art] || typeof id !== "string" || !/^[\w-]{1,40}$/.test(id)) throw new Fehler("unbekannt");
  if (NUR_ALLES.has(art) && geraet.rolle !== "alles") throw new Fehler("rechte", 403);
  if (felder === undefined) return;
  if (!felder || typeof felder !== "object" || Array.isArray(felder)) throw new Fehler("felder");
  for (const [k, v] of Object.entries(felder)) if (!Object.hasOwn(FELDER[art], k) || !FELDER[art][k](v)) throw new Fehler("feld_" + k.slice(0, 20));
}

// ---------- Mitteilungen (Web Push, RFC 8291 + 8292; Verfahren aus der Listen-App) ----------
async function hmac(schl, daten) {
  const k = await crypto.subtle.importKey("raw", schl, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, daten));
}
export async function vapid(db) {
  const lesen = () => db.prepare("SELECT privat, oeffentlich FROM push_schluessel WHERE id = 1").first();
  let z = await lesen();
  if (!z) {
    const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    await db.prepare("INSERT OR IGNORE INTO push_schluessel (id, privat, oeffentlich) VALUES (1, ?1, ?2)")
      .bind(JSON.stringify(await crypto.subtle.exportKey("jwk", k.privateKey)), b64u(await crypto.subtle.exportKey("raw", k.publicKey))).run();
    z = await lesen();
  }
  return z;
}
export async function vapidKopf(z, endpoint, jetzt = Date.now()) {
  const te = new TextEncoder(), teil = o => b64u(te.encode(JSON.stringify(o)));
  const ohne = teil({ typ: "JWT", alg: "ES256" }) + "." + teil({ aud: new URL(endpoint).origin, exp: Math.floor(jetzt / 1000) + 12 * 3600, sub: PUSH_ABSENDER });
  const k = await crypto.subtle.importKey("jwk", JSON.parse(z.privat), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, k, te.encode(ohne));
  return `vapid t=${ohne}.${b64u(sig)}, k=${z.oeffentlich}`;
}
export async function verschluesseln(abo, text) {
  const te = new TextEncoder(), eins = new Uint8Array([1]);
  const uaPub = unb64u(abo.keys.p256dh), auth = unb64u(abo.keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", as.publicKey));
  const ua = await crypto.subtle.importKey("raw", uaPub, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const geheim = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: ua }, as.privateKey, 256));
  const ikm = await hmac(await hmac(auth, geheim), verbinden(te.encode("WebPush: info\0"), uaPub, asPub, eins));
  const salz = crypto.getRandomValues(new Uint8Array(16));
  const prk = await hmac(salz, ikm);
  const cek = (await hmac(prk, verbinden(te.encode("Content-Encoding: aes128gcm\0"), eins))).slice(0, 16);
  const nonce = (await hmac(prk, verbinden(te.encode("Content-Encoding: nonce\0"), eins))).slice(0, 12);
  const k = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const inhalt = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, k, verbinden(te.encode(text), new Uint8Array([2]))));
  const kopf = new Uint8Array(21);
  kopf.set(salz); new DataView(kopf.buffer).setUint32(16, 4096); kopf[20] = 65;
  return verbinden(kopf, asPub, inhalt);
}
const aboOk = a => a && typeof a.endpoint === "string" && a.endpoint.length < 1000 && PUSH_DIENST.test(a.endpoint)
  && typeof a.keys?.p256dh === "string" && a.keys.p256dh.length < 200 && typeof a.keys?.auth === "string" && a.keys.auth.length < 100;
async function senden(db, nachricht, nurGeraet) {
  const abos = nurGeraet ? await db.prepare("SELECT endpoint, abo FROM abos WHERE geraet = ?1").bind(nurGeraet).all() : await db.prepare("SELECT endpoint, abo FROM abos").all();
  if (!abos.results.length) return 0;
  const z = await vapid(db);
  let n = 0;
  for (const a of abos.results) {
    try {
      const abo = JSON.parse(a.abo);
      const r = await fetch(abo.endpoint, { method: "POST",
        headers: { authorization: await vapidKopf(z, abo.endpoint), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: "172800", urgency: "normal" },
        body: await verschluesseln(abo, JSON.stringify(nachricht)) });
      if (r.status === 404 || r.status === 410) await db.prepare("DELETE FROM abos WHERE endpoint = ?1").bind(a.endpoint).run();
      else if (r.ok) n++;
    } catch (e) { console.log("Mitteilung", e?.message || e); }
  }
  return n;
}

// ---------- Datum ----------
export const stundeLux = ms => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Luxembourg", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms)).find(x => x.type === "hour").value);
export const tagLux = ms => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Luxembourg" }).format(new Date(ms));
const plus = (tag, n) => new Date(Date.parse(tag + "T12:00:00Z") + n * 86400e3).toISOString().slice(0, 10);
const kurz = tag => ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"][new Date(tag + "T12:00:00Z").getUTCDay()] + " " + tag.slice(8) + "." + tag.slice(5, 7) + ".";
// Ohne festen Termin gilt das Wochenende: frühestens Freitag, spätestens Sonntag
const frueh = g => g.fixed ? g.date : plus(g.date, -1);
const spaet = g => g.fixed ? g.date : plus(g.date, 1);
const wann = g => g.fixed ? kurz(g.date) + (g.time ? ", " + g.time + " Uhr" : "") : "Wochenende " + kurz(g.date).slice(3);

// ---------- Spielplan (OpenLigaDB, frei und ohne Anmeldung) ----------
const NAMEN = { S04: "Schlacke", Bayern: "München", "Union Berlin": "Union" }; // „Schlacke“ steht so in der Excel des Nutzers
async function holen(pfad) {
  const r = await fetch(QUELLE + pfad, { headers: { accept: "application/json" } });
  if (!r.ok) throw new Error("OpenLigaDB " + r.status);
  const d = await r.json();
  if (!Array.isArray(d)) throw new Error("OpenLigaDB: keine Liste");
  return d;
}
export async function abgleichen(db, jetzt) {
  const heute = tagLux(jetzt), [hj, hm] = heute.split("-").map(Number), J = hm >= 7 ? hj : hj - 1;
  const alt = new Map((await alle(db, "games")).map(g => [g.id, g])), leute = new Map((await alle(db, "people")).map(p => [p.id, p.name]));
  const stand = (await alle(db, "meta")).find(m => m.id === "sync") || {}, bekannt = new Set(stand.known || []);
  const neu = [], geaendert = [];
  let gefunden = 0;
  for (const jahr of [J, J + 1]) for (const [vor, comp, liga] of [["bl", "Bundesliga", "bl1"], ["cl", "Champions League", "ucl"]]) {
    let spiele;
    try { spiele = await holen(`${liga}/${jahr}/${encodeURIComponent(VEREIN)}`); }
    catch (e) { if (jahr === J) throw e; continue; } // die nächste Saison darf fehlen
    for (const m of spiele) {
      if (m.team1?.teamName !== VEREIN || !/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(m.matchDateTime || "")) continue;
      const n = Number(m.group?.groupOrderID), id = `${vor}${jahr === 2026 ? "" : jahr + "-"}${String(n).padStart(2, "0")}`;
      if (!Number.isInteger(n)) continue;
      gefunden++;
      const g = alt.get(id), date = m.matchDateTime.slice(0, 10), zeit = m.matchDateTime.slice(11, 16);
      if (!g && bekannt.has(id)) continue; // vom Nutzer gelöscht
      // Noch nicht angesetzte Spieltage stehen in der Quelle alle auf derselben Zeit (Sa 15:30). Letzter Spieltag: immer gleichzeitig.
      let fixed = zeit !== "00:00";
      if (fixed && vor === "bl" && n !== 34 && date >= heute && !(g?.src?.fixed && g.src.date === date && g.src.time === zeit))
        fixed = new Set((await holen(`${liga}/${jahr}/${n}`)).map(x => x.matchDateTime)).size > 1;
      const src = { date, time: fixed ? zeit : "", fixed };
      bekannt.add(id);
      if (!g) {
        const s = m.team2?.shortName || m.team2?.teamName || "?", spiel = { comp, opp: (NAMEN[s] || s).slice(0, 40), who: null, paid: false, sent: false, note: "", ...src, src };
        await setzen(db, "games", id, spiel); neu.push(spiel); continue;
      }
      if (g.src && g.src.date === src.date && g.src.time === src.time && g.src.fixed === src.fixed) continue; // von Hand Geändertes bleibt
      const f = { src };
      for (const k of ["date", "time", "fixed"]) if (g[k] !== src[k]) f[k] = src[k];
      const sichtbar = Object.keys(f).length > 1;
      if (sichtbar && g.fixed && fixed && g.date !== date) f.moved = `Verlegt: jetzt ${kurz(date)}, vorher ${kurz(g.date)}`;
      await aendern(db, "games", id, f);
      if (sichtbar && date >= heute) geaendert.push({ vorher: g, jetzt: { ...g, ...f }, wer: g.who && leute.get(g.who) });
    }
  }
  if (!gefunden) throw new Error("Keine Spiele gefunden");
  await setzen(db, "meta", "sync", { checked: new Date(jetzt).toISOString(), known: [...bekannt].sort() });
  return { neu, geaendert };
}
export function meldungen({ neu, geaendert }) {
  const r = [];
  if (geaendert.length) r.push({
    titel: geaendert.length === 1 ? `BVB – ${geaendert[0].jetzt.opp}: neuer Termin` : `${geaendert.length} neue Termine`,
    text: geaendert.slice(0, 6).map(({ vorher, jetzt, wer }) => (geaendert.length > 1 ? jetzt.opp + ": " : "") + wann(jetzt) + (vorher.fixed ? ` statt ${wann(vorher)}` : "") + (wer ? `. Es geht: ${wer}` : "")).join("\n") + (geaendert.length > 6 ? "\n…" : "") });
  if (neu.length) r.push({ titel: neu.length === 1 ? "Neues Heimspiel" : `${neu.length} neue Heimspiele`,
    text: neu.length === 1 ? `${neu[0].opp}, ${wann(neu[0])}` : `${neu.slice(0, 4).map(g => g.opp).join(", ")}${neu.length > 4 ? " …" : ""}` });
  return r;
}

// ---------- Tägliche Arbeit ----------
export async function taeglich(db, jetzt) {
  await schema(db);
  const heute = tagLux(jetzt), h = stundeLux(jetzt);
  // Einmal am Tag ab 10 Uhr. Klappt der Abgleich nicht, versucht es die nächste Stunde wieder (bis 20 Uhr).
  if (h < 10 || h > 20) return;
  if (!(await db.prepare("SELECT 1 AS x FROM gemeldet WHERE schluessel = ?1").bind("plan:" + heute).first())) {
    try {
      const e = await abgleichen(db, jetzt);
      await merken(db, "plan:" + heute, jetzt);
      for (const m of meldungen(e)) await senden(db, m);
    } catch (e) {
      console.log("Abgleich", e?.message || e);
      const s = (await alle(db, "meta")).find(m => m.id === "sync"), seit = s && Date.parse(s.checked);
      if (seit && jetzt - seit > 5 * 86400e3 && await merken(db, "ausfall:" + s.checked, jetzt))
        await senden(db, { titel: "Spielplan nicht erreichbar", text: "Seit fünf Tagen konnte ich keine Termine abholen. Bitte Verlegungen selbst prüfen." });
    }
  }
  if (await merken(db, "tag:" + heute, jetzt)) {
    await freieMelden(db, jetzt);
    for (const g of await alle(db, "games")) if (plus(spaet(g), LINKS_TAGE) < heute) await weg(db, "links", g.id);
    await db.prepare("DELETE FROM codes WHERE bis < ?1").bind(jetzt).run();
    await db.prepare("DELETE FROM gemeldet WHERE am < ?1").bind(jetzt - 400 * 86400e3).run();
  }
}
// Vier Wochen vorher ist noch niemand eingeteilt: einmal je Spiel melden
export async function freieMelden(db, jetzt) {
  const heute = tagLux(jetzt), grenze = plus(heute, VORLAUF_TAGE), frei = [];
  for (const g of await alle(db, "games")) {
    if (g.who || spaet(g) < heute || frueh(g) > grenze) continue;
    if (await db.prepare("SELECT 1 AS x FROM gemeldet WHERE schluessel = ?1").bind("frei:" + g.id).first()) continue;
    frei.push(g);
  }
  if (!frei.length) return 0;
  frei.sort((a, b) => a.date < b.date ? -1 : 1);
  const n = await senden(db, frei.length === 1
    ? { titel: `Wer geht zu BVB – ${frei[0].opp}?`, text: `${wann(frei[0])}: Es ist noch niemand eingetragen.`, spiel: frei[0].id }
    : { titel: `${frei.length} Spiele noch ohne Zuschauer`, text: frei.slice(0, 6).map(g => `${g.opp}, ${wann(g)}`).join("\n"), spiel: frei[0].id });
  if (n) for (const g of frei) await merken(db, "frei:" + g.id, jetzt); // kam nirgends an: morgen wieder
  return n;
}

// ---------- Anfragen ----------
async function geraetAnlegen(db, name, rolle, jetzt) {
  const token = zufall(32);
  await db.prepare("INSERT INTO geraete (hash, id, name, rolle, seit, zuletzt) VALUES (?1, ?2, ?3, ?4, ?5, ?5)").bind(await sha(token), zufall(9), name, rolle, jetzt).run();
  return token;
}
const nameOk = s => typeof s === "string" && s.trim().length >= 1 && s.trim().length <= 40;
const eingerichtet = async db => !!(await db.prepare("SELECT 1 AS x FROM geraete WHERE rolle = 'alles' LIMIT 1").first());
async function stand(db, ich) {
  const alles = ich.rolle === "alles", sync = (await alle(db, "meta")).find(m => m.id === "sync");
  return { ich: { id: ich.id, name: ich.name, rolle: ich.rolle }, games: await alle(db, "games"), people: await alle(db, "people"),
    contacts: alles ? await alle(db, "contacts") : [], links: alles ? await alle(db, "links") : [], fanclubs: alles ? await alle(db, "fanclubs") : [], geprueft: sync?.checked || null,
    geraete: alles ? (await db.prepare("SELECT id, name, rolle, zuletzt, EXISTS (SELECT 1 FROM abos WHERE abos.geraet = geraete.id) AS push FROM geraete ORDER BY seit").all()).results : [] };
}
export async function bearbeiten(was, body, env, jetzt = Date.now()) {
  const db = env.DB;
  await schema(db);
  if (was === "einrichten") { // nur solange kein Besitzer-Gerät existiert
    if (!nameOk(body.name)) throw new Fehler("name");
    if (await eingerichtet(db)) throw new Fehler("schon_eingerichtet", 403);
    return { token: await geraetAnlegen(db, body.name.trim(), "alles", jetzt) };
  }
  if (was === "beitreten") {
    if (!nameOk(body.name)) throw new Fehler("name");
    const c = await db.prepare("DELETE FROM codes WHERE code = ?1 RETURNING rolle, bis").bind(String(body.code || "").toUpperCase().replace(/[^A-Z0-9]/g, "")).first();
    if (!c || c.bis < jetzt) throw new Fehler("code", 403);
    return { token: await geraetAnlegen(db, body.name.trim(), c.rolle, jetzt) };
  }
  const hash = typeof body.token === "string" && body.token.length < 100 ? await sha(body.token) : "";
  const ich = await db.prepare("SELECT id, name, rolle, zuletzt FROM geraete WHERE hash = ?1").bind(hash).first();
  if (!ich) throw new Fehler("anmelden", 401);
  if (jetzt - ich.zuletzt > 3600e3) await db.prepare("UPDATE geraete SET zuletzt = ?2 WHERE hash = ?1").bind(hash, jetzt).run();
  const nurAlles = () => { if (ich.rolle !== "alles") throw new Fehler("rechte", 403); };
  switch (was) {
    case "stand": return stand(db, ich);
    case "aendern": pruefen(body.art, body.id, body.felder, ich); await aendern(db, body.art, body.id, body.felder); return stand(db, ich);
    case "setzen": pruefen(body.art, body.id, body.felder, ich); await setzen(db, body.art, body.id, body.felder); return stand(db, ich);
    case "weg":
      pruefen(body.art, body.id, undefined, ich);
      await weg(db, body.art, body.id);
      return stand(db, ich);
    case "einspielen": { // Sicherung: ersetzt nichts Fremdes, schreibt nur die enthaltenen Einträge
      nurAlles();
      const liste = [];
      for (const art of Object.keys(FELDER)) for (const { id, ...f } of Array.isArray(body.daten?.[art]) ? body.daten[art] : []) { pruefen(art, id, f, ich); liste.push([art, id, f]); }
      if (!liste.length || liste.length > 500) throw new Fehler("sicherung");
      for (const x of liste) await setzen(db, ...x);
      return stand(db, ich);
    }
    case "einladen": {
      nurAlles();
      const code = neuerCode();
      await db.prepare("INSERT INTO codes (code, rolle, bis) VALUES (?1, ?2, ?3)").bind(code, body.rolle === "alles" ? "alles" : "mit", jetzt + EINLADUNG_MS).run();
      return { code };
    }
    case "geraet_weg": {
      nurAlles();
      if (body.id === ich.id) throw new Fehler("eigenes");
      await db.prepare("DELETE FROM abos WHERE geraet = ?1").bind(String(body.id)).run();
      await db.prepare("DELETE FROM geraete WHERE id = ?1").bind(String(body.id)).run();
      return stand(db, ich);
    }
    case "plan_holen": {
      nurAlles();
      const e = await abgleichen(db, jetzt);
      return { ...(await stand(db, ich)), meldungen: meldungen(e) };
    }
    case "push_schluessel": return { schluessel: (await vapid(db)).oeffentlich };
    case "abo":
      if (!aboOk(body.abo)) throw new Fehler("abo");
      await db.prepare("INSERT INTO abos (endpoint, geraet, abo) VALUES (?1, ?2, ?3) ON CONFLICT (endpoint) DO UPDATE SET geraet = excluded.geraet, abo = excluded.abo")
        .bind(body.abo.endpoint, ich.id, JSON.stringify({ endpoint: body.abo.endpoint, keys: { p256dh: body.abo.keys.p256dh, auth: body.abo.keys.auth } })).run();
      return { ok: true };
    case "abo_weg": await db.prepare("DELETE FROM abos WHERE geraet = ?1").bind(ich.id).run(); return { ok: true };
    case "probe": return { gesendet: await senden(db, { titel: "BVB-Karten", text: "Mitteilungen kommen an." }, ich.id) };
  }
  throw new Fehler("unbekannt", 404);
}

export default {
  async fetch(req, env) {
    if (req.method === "OPTIONS") return antwort({});
    const url = new URL(req.url);
    try {
      if (req.method === "GET" && url.pathname === "/") {
        if (env.DB) await schema(env.DB);
        return antwort({ app: "bvb-karten", fassung: FASSUNG, db: !!env.DB, eingerichtet: env.DB ? await eingerichtet(env.DB) : false });
      }
      const m = url.pathname.match(/^\/api\/([a-z_]+)$/);
      if (!m || req.method !== "POST") return antwort({ fehler: "unbekannt" }, 404);
      if (!env.DB) return antwort({ fehler: "keine_datenbank" }, 500);
      let body;
      try { const t = await req.text(); if (t.length > 300000) throw 0; body = JSON.parse(t || "{}"); if (!body || typeof body !== "object") throw 0; } catch (e) { return antwort({ fehler: "json" }, 400); }
      return antwort(await bearbeiten(m[1], body, env));
    } catch (e) {
      if (e instanceof Fehler) return antwort({ fehler: e.code }, e.status);
      console.log("Fehler", e?.stack || e);
      return antwort({ fehler: "server" }, 500);
    }
  },
  async scheduled(ev, env, ctx) { if (env.DB) ctx.waitUntil(taeglich(env.DB, Date.now())); },
};
