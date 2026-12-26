// node test/worker.mjs — Worker gegen nachgebautes D1, Spielplan und Push-Dienst nachgestellt.
import assert from "node:assert/strict";
import { fakeD1 } from "./d1.mjs";
import w, { bearbeiten, taeglich, tagLux } from "../worker/worker.js";

const env = { DB: fakeD1() }, T = s => Date.parse(s);
let jetzt = T("2026-12-28T10:30:00Z"), push = [], kaputt = false, pushStatus = 201;
const sp = (n, dt, gegner, kurz) => ({ group: { groupOrderID: n }, matchDateTime: dt, team1: { teamName: "Borussia Dortmund" }, team2: { teamName: gegner, shortName: kurz } });
const plan = { bl1: { 2026: [sp(15, "2027-01-08T20:30:00", "1. FSV Mainz 05", "Mainz"), sp(21, "2027-02-13T15:30:00", "VfB Stuttgart", "Stuttgart"), sp(23, "2027-02-27T15:30:00", "Union", "Union Berlin"),
  { ...sp(16, "2027-01-13T18:30:00", "x", "x"), team1: { teamName: "RB Leipzig" }, team2: { teamName: "Borussia Dortmund" } }] }, ucl: { 2026: [sp(8, "2027-01-27T21:00:00", "AEK Athen", "AEK Athen")] } };
const offen = new Set(["23"]);
globalThis.fetch = async (u, o) => {
  if (u.startsWith("https://api.openligadb.de/")) {
    if (kaputt) return new Response("x", { status: 503 });
    const [, liga, jahr, rest] = u.match(/getmatchdata\/(\w+)\/(\d+)\/(.+)$/);
    if (/^\d+$/.test(rest)) return Response.json(offen.has(rest) ? [{ matchDateTime: "a" }, { matchDateTime: "a" }] : [{ matchDateTime: "a" }, { matchDateTime: "b" }]);
    assert.equal(decodeURIComponent(rest), "Borussia Dortmund");
    return Response.json(plan[liga][jahr] || []);
  }
  push.push({ u, o }); return new Response("", { status: pushStatus });
};
const api = (was, b = {}) => bearbeiten(was, b, env, jetzt);
const fehler = (p, code) => assert.rejects(p, e => (assert.equal(e.code, code), true));

// Einrichten nur einmal, Rollen
const { token } = await api("einrichten", { name: "Anna" });
await fehler(api("einrichten", { name: "Fremd" }), "schon_eingerichtet");
await fehler(api("stand", { token: "x" }), "anmelden");
await fehler(api("beitreten", { name: "V", code: "AAAAAAAA" }), "code");
const { code } = await api("einladen", { token, rolle: "mit" });
const mit = (await api("beitreten", { name: "Ben", code: code.toLowerCase() })).token;
await fehler(api("beitreten", { name: "V", code }), "code"); // nur einmal
const setz = (art, id, felder, t = token) => api("setzen", { token: t, art, id, felder });
await setz("people", "ben", { name: "Ben", self: false, order: 1 });
await setz("links", "bl15", { urls: "https://geheim.example/1" });
await setz("contacts", "ben", { phone: "+352 1", mail: "" });
let s = await api("stand", { token: mit });
assert.deepEqual([s.links, s.contacts, s.geraete, s.fanclubs], [[], [], [], []]);
s = await setz("fanclubs", "bvblu", { paid: ["2026-01-05"] }); assert.deepEqual(s.fanclubs, [{ id: "bvblu", paid: ["2026-01-05"] }]);
assert.deepEqual((await api("stand", { token: mit })).fanclubs, []); await fehler(setz("fanclubs", "bvblu", { paid: [] }, mit), "rechte");
await fehler(setz("fanclubs", "bvblu", { paid: ["gestern"] }), "feld_paid");
await fehler(setz("links", "bl15", { urls: "" }, mit), "rechte");
await fehler(api("weg", { token: mit, art: "contacts", id: "ben" }), "rechte");
for (const x of ["plan_holen", "einladen", "geraet_weg", "einspielen"]) await fehler(api(x, { token: mit }), "rechte");
await fehler(setz("meta", "sync", {}), "unbekannt");
await fehler(setz("games", "a", { boese: 1 }), "feld_boese");
await fehler(setz("games", "a", { __proto__x: 1, constructor: 1 }), "feld___proto__x");
const alterCode = (await api("einladen", { token })).code; jetzt += 49 * 3600e3;
await fehler(api("beitreten", { name: "V", code: alterCode }), "code"); jetzt -= 49 * 3600e3;

// Abgleich
s = await api("plan_holen", { token });
assert.equal(s.games.length, 4); assert.equal(s.meldungen[0].titel, "4 neue Heimspiele");
const G = async id => (await api("stand", { token })).games.find(g => g.id === id);
assert.deepEqual([(await G("bl23")).fixed, (await G("bl23")).time, (await G("bl23")).opp], [false, "", "Union"]);
assert.equal((await G("bl21")).fixed, true); assert.equal((await G("cl08")).time, "21:00");
for (const x of ["aendern", "setzen", "weg"]) for (const art of ["games", "people"]) await fehler(api(x, { token: mit, art, id: art === "games" ? "bl15" : "ben", felder: {} }), "rechte"); // nur anschauen
await api("aendern", { token, art: "games", id: "bl15", felder: { who: "ben", paid: true } });
await api("aendern", { token, art: "games", id: "bl21", felder: { time: "16:00" } });
s = await api("plan_holen", { token }); assert.deepEqual(s.meldungen, []); assert.equal((await G("bl21")).time, "16:00"); // von Hand bleibt
await api("weg", { token, art: "games", id: "cl08" }); await api("plan_holen", { token }); assert.equal(await G("cl08"), undefined); // Gelöschtes bleibt weg

// Mitteilungen: Abo mit echtem Schlüssel, damit die Verschlüsselung läuft
const k = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const b64 = b => Buffer.from(b).toString("base64url"), pub = new Uint8Array(await crypto.subtle.exportKey("raw", k.publicKey)), auth = crypto.getRandomValues(new Uint8Array(16));
await fehler(api("abo", { token, abo: { endpoint: "https://boese.example/", keys: { p256dh: "a", auth: "b" } } }), "abo");
await api("abo", { token, abo: { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: b64(pub), auth: b64(auth) } } });
async function lesen({ o }) { // entschlüsseln wie das Handy
  const b = o.body, salz = b.slice(0, 16), as = b.slice(21, 86), te = new TextEncoder();
  const hm = async (s, d) => new Uint8Array(await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", s, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), d));
  const g = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: await crypto.subtle.importKey("raw", as, { name: "ECDH", namedCurve: "P-256" }, false, []) }, k.privateKey, 256));
  const cat = (...x) => new Uint8Array(Buffer.concat(x.map(y => Buffer.from(y)))), ikm = await hm(await hm(auth, g), cat(te.encode("WebPush: info\0"), pub, as, [1]));
  const prk = await hm(salz, ikm), cek = (await hm(prk, cat(te.encode("Content-Encoding: aes128gcm\0"), [1]))).slice(0, 16), iv = (await hm(prk, cat(te.encode("Content-Encoding: nonce\0"), [1]))).slice(0, 12);
  const t = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["decrypt"]), b.slice(86)));
  return JSON.parse(new TextDecoder().decode(t.slice(0, -1)));
}
const lauf = async zeit => { push = []; await taeglich(env.DB, T(zeit)); return Promise.all(push.map(lesen)); };

// Erinnerung genau vier Wochen vorher, einmal; nachts nie
assert.deepEqual(await lauf("2027-01-15T10:30:00Z"), []);               // 29 Tage vor Stuttgart
assert.deepEqual(await lauf("2027-01-16T03:30:00Z"), []);
pushStatus = 500; await lauf("2027-01-16T10:30:00Z"); pushStatus = 201; // kam nicht an: am nächsten Tag wieder
let n = await lauf("2027-01-17T10:30:00Z");
assert.equal(n.length, 1); assert.equal(n[0].titel, "Wer geht zu BVB – Stuttgart?"); assert.equal(n[0].spiel, "bl21"); assert.match(n[0].text, /Sa 13\.02\./);
assert.deepEqual(await lauf("2027-01-17T11:30:00Z"), []); assert.deepEqual(await lauf("2027-01-18T10:30:00Z"), []);
assert.equal((await api("stand", { token })).links.length, 0);           // Mainz-Link nach drei Tagen weg

// Verlegt und angesetzt: eine Mitteilung; eingeteilte Person steht drin, Haken bleiben
await api("aendern", { token, art: "games", id: "bl21", felder: { who: "ben", paid: true, sent: false } });
plan.bl1[2026][1].matchDateTime = "2027-02-14T17:30:00"; offen.clear();
n = await lauf("2027-01-19T10:30:00Z");
assert.equal(n.length, 1); assert.equal(n[0].titel, "2 neue Termine"); assert.match(n[0].text, /Stuttgart: So 14\.02\., 17:30 Uhr statt Sa 13\.02\., 16:00 Uhr\. Es geht: Ben\nUnion: Sa 27\.02\., 15:30 Uhr/);
let g = await G("bl21"); assert.deepEqual([g.date, g.who, g.paid], ["2027-02-14", "ben", true]); assert.match(g.moved, /jetzt So 14\.02\., vorher Sa 13\.02\./);

// Quelle weg: nichts geht verloren, nach fünf Tagen eine Meldung; danach neue Saison
kaputt = true; assert.deepEqual(await lauf("2027-01-20T10:30:00Z"), []);
n = await lauf("2027-01-25T10:30:00Z"); assert.equal(n[0].titel, "Spielplan nicht erreichbar"); assert.deepEqual(await lauf("2027-01-25T11:30:00Z"), []);
kaputt = false; plan.bl1[2027] = [sp(1, "2027-08-28T15:30:00", "HSV", "HSV")]; offen.add("1");
await api("aendern", { token, art: "games", id: "bl23", felder: { who: "ben" } });
n = await lauf("2027-07-02T10:30:00Z"); assert.ok(n.some(x => x.titel === "Neues Heimspiel")); assert.equal((await G("bl2027-01")).fixed, false);

// Sicherung, Gerät entfernen, HTTP-Hülle
s = await api("einspielen", { token, daten: { people: [{ id: "carl", name: "Carl", self: false, order: 2 }] } }); assert.equal(s.people.length, 2);
await fehler(api("einspielen", { token, daten: { people: [{ id: "x", name: "" }] } }), "feld_name");
await api("geraet_weg", { token, id: s.geraete.find(x => x.rolle === "mit").id }); await fehler(api("stand", { token: mit }), "anmelden");
const r = await (await w.fetch(new Request("https://x/"), env)).json(); assert.deepEqual([r.db, r.eingerichtet], [true, true]);
assert.equal((await w.fetch(new Request("https://x/api/stand", { method: "POST", body: "kein json" }), env)).status, 400);
assert.equal(tagLux(T("2026-12-31T23:30:00Z")), "2027-01-01");
console.log("Worker: alles grün");
