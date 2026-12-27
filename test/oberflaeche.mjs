// node test/oberflaeche.mjs [--bilder <ordner>] — App im Browser gegen den echten Worker-Code mit nachgebautem D1.
import assert from "node:assert/strict";
import http from "node:http"; import fs from "node:fs"; import { createRequire } from "node:module";
import { fakeD1 } from "./d1.mjs"; import w from "../worker/worker.js";
const { chromium } = createRequire(import.meta.url)("playwright");
const bilder = process.argv.includes("--bilder") && process.argv[process.argv.indexOf("--bilder") + 1];
const env = { DB: fakeD1() }, wurzel = new URL("..", import.meta.url).pathname, echt = globalThis.fetch;
const tag = n => new Date(Date.now() + n * 86400e3).toISOString().slice(0, 10);
globalThis.fetch = async u => { const t = String(u), S = (n, d, g) => ({ group: { groupOrderID: n }, matchDateTime: d, team1: { teamName: "Borussia Dortmund" }, team2: { teamName: g, shortName: g } });
  if (/\/\d+$/.test(t)) return Response.json([{ matchDateTime: "a" }, { matchDateTime: "b" }]);
  return Response.json(t.includes("/bl1/2026/") ? [S(15, tag(13) + "T20:30:00", "Mainz"), S(17, tag(21) + "T15:30:00", "Freiburg"), S(13, tag(-14) + "T15:30:00", "Augsburg")] : []); };
const typ = { html: "text/html; charset=utf-8", js: "text/javascript", webp: "image/webp", png: "image/png", webmanifest: "application/manifest+json" };
let fassung = "", bremse = 0;
const srv = http.createServer(async (q, r) => {
  if (q.url.startsWith("/worker")) {
    let b = ""; for await (const c of q) b += c;
    const a = await w.fetch(new Request("http://x" + q.url.slice(7), { method: q.method, ...(q.method === "POST" ? { body: b } : {}) }), env);
    r.writeHead(a.status, Object.fromEntries(a.headers)); return r.end(await a.text());
  }
  const p = wurzel + (q.url.split("?")[0] === "/" ? "index.html" : q.url.split("?")[0].slice(1));
  if (!fs.existsSync(p)) { r.writeHead(404); return r.end(); }
  let inhalt = fs.readFileSync(p);
  if (p.endsWith("index.html")) { if (bremse) await new Promise(f => setTimeout(f, bremse)); if (fassung) inhalt = String(inhalt).replace(/FASSUNG='[^']+'/, `FASSUNG='${fassung}'`); }
  r.writeHead(200, { "content-type": typ[p.split(".").pop()] || "text/plain", "cache-control": "max-age=600" }); r.end(inhalt); // wie GitHub Pages
}).listen(0);
const url = `http://localhost:${srv.address().port}/`, b = await chromium.launch(), fehler = [];
const handy = async (o = {}) => { const c = await b.newContext({ viewport: { width: 390, height: 844 }, ...o }), p = await c.newPage();
  await c.route(/fonts\.g/, r => r.abort()); await p.addInitScript(u => { window.BVB_WORKER = u + "worker"; }, url);
  p.on("pageerror", e => fehler.push(e.message)); p.on("response", r => r.status() === 404 && fehler.push("404 " + r.url())); await p.goto(url); return p; };
const foto = async (p, n, voll = true) => bilder && p.screenshot({ path: `${bilder}/${n}.png`, fullPage: voll });
const breit = async p => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0, "seitlich scrollbar");
const warte = (p, s) => p.waitForFunction(x => document.body.innerText.includes(x), s, { timeout: 5000 });

const a = await handy(); await warte(a, "Du richtest die App ein"); await foto(a, "1-anmelden"); await breit(a);
await a.locator("#lname").pressSequentially("Anna"); await a.click("#lgo"); await warte(a, "Noch keine Spiele");
await a.click("#tabs [data-t=mehr]"); await a.click("#planjetzt"); await warte(a, "3 neue Heimspiele");
// Neue Person mit Kontakt, gleich zugeteilt
await a.click('#tabs [data-t=karten]'); await warte(a, 'Mainz');
await a.locator('[data-id=bl15] .hd').click(); await a.locator('[data-id=bl15] [data-a=other]').click();
await a.locator("#pname").pressSequentially("<b>Test</b>"); await a.locator("#pphone").pressSequentially("0049 171 5550100"); await a.locator("#dperson .main").click();
await a.waitForFunction(() => document.querySelector('[data-id=bl15] .pn').textContent === "<b>Test</b>");
await a.locator('[data-id=bl15] [data-a=paid]').click(); await a.waitForSelector('[data-id=bl15] [data-a=paid][aria-pressed=true]');
await a.locator('[data-id=bl15] [data-a=send]').click(); await a.locator("#slink").pressSequentially("https://tickets.example/abc");
assert.match(decodeURIComponent(await a.getAttribute("#swa", "href")), /wa\.me\/491715550100\?text=Hallo <b>Test<\/b>,[^]*tickets\.example\/abc/);
await foto(a, "2-schicken", false); await a.click("#sdone"); await a.waitForSelector('[data-id=bl15] [data-a=sent][aria-pressed=true]');
await a.waitForFunction(() => /1 Link/.test(document.querySelector('[data-id=bl15] [data-a=send]').textContent));
// Zweites Handy mit Code: sieht den Stand, aber keine Links und Kontakte
await a.click('#tabs [data-t=leute]'); await warte(a, 'Heimspiele der Saison'); assert.equal(await a.isVisible('#list'), false); assert.match(await a.textContent('#people'), /Test.*1/); await foto(a, '5-leute', false); await a.click('#tabs [data-t=fanclub]'); assert.equal(await a.locator('[data-tab]:visible').count(), 1);
const cl = a.locator('[data-c=bvblu]'); const webA = cl.locator('[data-g=web]'); assert.equal(await webA.getAttribute('href'), 'https://www.bvb.lu/'); assert.equal(await cl.locator('[data-g=insta]').getAttribute('href'), 'https://www.instagram.com/fanclubbvb.lu'); assert.equal(await cl.locator('[data-ge=wa]').count(), 0);
const stift = async (o, k, w) => { await o.locator(`[data-ge=${k}]`).click(); await a.fill('#wlink', w); await a.click('#dgruppe .main'); };
const ziel = (k, h) => a.waitForFunction(([k, h]) => document.querySelector(`[data-c=bvblu] [data-g=${k}]`).href === h, [k, h]);
await stift(cl, 'web', 'javascript:alert(1)'); assert.equal(await a.isVisible('#dgruppe'), true); await a.click('#dgruppe .x');
await stift(cl, 'web', 'www.neu.example/start'); await ziel('web', 'https://www.neu.example/start'); await stift(cl, 'web', ''); await ziel('web', 'https://www.bvb.lu/');
await stift(cl, 'insta', 'https://www.instagram.com/neu.name?dmpr=geheim'); await ziel('insta', 'https://www.instagram.com/neu.name'); await stift(cl, 'insta', ''); await ziel('insta', 'https://www.instagram.com/fanclubbvb.lu');
const sk = a.locator('[data-c=sonnenkoenige]'), sig = 'https://signal.group/#CjQKIAbc_def-1234567890abcdefXYZ';
await sk.locator('[data-ge=signal]').click(); await a.fill('#wlink', 'https://chat.whatsapp.com/AbCdEf1234567890'); await a.click('#dgruppe .main'); await warte(a, 'kein Link für Signal-Gruppe'); await a.fill('#wlink', sig); await a.click('#dgruppe .main');
await sk.locator('[data-g=signal]').waitFor(); assert.equal(await sk.locator('[data-g=signal]').getAttribute('href'), sig); assert.equal(await sk.locator('[data-g=wa]').isVisible(), false);
await sk.locator('[data-ge=signal]').click(); assert.equal(await a.inputValue('#wlink'), sig); await a.click('#dgruppe .x'); await sk.locator('[data-ge=wa]').click(); assert.equal(await a.inputValue('#wlink'), ''); await a.fill('#wlink', 'https://chat.whatsapp.com/ZZZZEf1234567890'); await a.click('#dgruppe .main'); await sk.locator('[data-g=wa]').waitFor(); assert.equal(await sk.locator('[data-g=wa]').getAttribute('href'), 'https://chat.whatsapp.com/ZZZZEf1234567890');
await cl.locator('input').fill('2026-01-05'); await cl.locator('form button').click(); await warte(a, 'Zuletzt bezahlt am 5. Januar 2026');
await cl.locator('input').fill('2025-02-01'); await cl.locator('form button').click(); await cl.locator('li').nth(1).waitFor(); assert.match(await cl.locator('.wann').textContent(), /5\. Januar 2026/);
await cl.locator('li button').first().click(); await warte(a, 'Zuletzt bezahlt am 1. Februar 2025'); await a.click('#toast button'); await warte(a, 'Zuletzt bezahlt am 5. Januar 2026'); await foto(a, '6-fanclub', false); await breit(a); await a.click('#tabs [data-t=mehr]');
await a.click('[data-ein=mit]'); await a.waitForFunction(() => document.querySelector("#ecode").textContent.length === 8);
const code = await a.textContent("#ecode"); await foto(a, "3-einstellungen", false); await breit(a); await a.click('#tabs [data-t=karten]'); await foto(a, '7-karten', false); await breit(a);
const v = await handy({ colorScheme: "dark" }); await warte(v, "Einladungscode"); await v.locator("#lname").pressSequentially("Ben"); await v.locator("#lcode").pressSequentially("FALSCH22"); await v.click("#lgo"); await warte(v, "stimmt nicht");
await v.fill("#lcode", code); await v.click("#lgo"); await warte(v, "Kommende Heimspiele"); await v.locator('[data-id=bl15] .hd').click();
assert.equal(await v.locator('[data-a=send], #nsend').count(), 0); assert.ok(!(await v.evaluate(() => localStorage.getItem("bvb-stand"))).includes("tickets.example")); assert.ok(!(await v.evaluate(() => localStorage.getItem("bvb-stand"))).includes("chat.whatsapp"));
await v.locator('[data-id=bl17] .hd').click(); await warte(v, 'Bundesliga, '); assert.equal(await v.locator('.bd button').count(), 0); await v.click('#tabs [data-t=leute]'); assert.equal(await v.locator('#leute button:visible').count(), 0);
await a.locator('[data-id=bl17] .hd').click(); await a.locator('[data-id=bl17] [data-a=who]').first().click(); await a.waitForFunction(() => document.querySelector('[data-id=bl17] .pn').textContent === "<b>Test</b>");
await v.reload(); await v.waitForFunction(() => document.querySelector('[data-id=bl17] .pn')?.textContent === "<b>Test</b>");
assert.equal(await v.isVisible("#tabs [data-t=fanclub]"), false); await v.click("#tabs [data-t=mehr]"); assert.equal(await v.isVisible("#nuralles"), false); await foto(v, "4-mitmachen"); await breit(v);
await a.locator('[data-id=bl17] [data-a=edit]').click(); await a.fill('#gnote', 'Parkplatz'); await a.locator('#dgame .main').click(); await warte(a, 'Parkplatz');
await v.click('#tabs [data-t=karten]'); await v.locator('[data-id=bl17] .hd').click(); await foto(v, '8-anschauen');
// Änderung kommt an; Rückgängig; Neuladen; ohne Netz bleibt der letzte Stand
await a.reload(); await a.waitForFunction(() => document.querySelector('[data-id=bl17] .pn')?.textContent === "<b>Test</b>");
await a.locator('[data-id=bl17] .hd').click(); await a.locator('[data-id=bl17] [data-a=who]').first().click(); await warte(a, "wieder frei"); await a.click("#toast button"); await a.waitForFunction(() => document.querySelector('[data-id=bl17] .pn').textContent === "<b>Test</b>");
await a.evaluate(() => navigator.serviceWorker.ready); await a.waitForTimeout(400); await a.context().setOffline(true); await a.reload(); await warte(a, "Mainz"); await warte(a, "Ohne Verbindung"); await a.context().setOffline(false);
// Neue Fassung: App kommt aus dem Hintergrund zurück; nicht mitten in einer Eingabe
const zurueck = () => a.evaluate(() => document.dispatchEvent(new Event("visibilitychange"))), steht = t => a.waitForFunction(x => document.querySelector("#fuss").textContent.includes(x), t, { timeout: 15000 });
await a.reload(); await warte(a, "Mainz"); await a.locator('[data-id=bl17] .hd').click(); await a.locator('[data-id=bl17] [data-a=edit]').click();
fassung = "TEST-1"; await zurueck(); await a.waitForTimeout(500); assert.equal(await a.isVisible("#dgame"), true); assert.ok(!(await a.textContent("#fuss")).includes("TEST-1"));
await a.click("#dgame .x"); await zurueck(); await steht("TEST-1");
// Langsames Netz: erst die gespeicherte Seite, dann von selbst die neue
fassung = "TEST-2"; bremse = 4000; await a.reload(); await steht("TEST-1"); await steht("TEST-2"); bremse = 0; fassung = ""; await a.reload(); await warte(a, "Mainz");
// Mitteilung antippen öffnet das Spiel
await a.goto(url + "?spiel=bl17"); await a.waitForSelector('[data-id=bl17] [aria-expanded=true]');
// Gerät entfernen meldet es ab
await a.click("#tabs [data-t=mehr]"); for (let i = 0; i < 2; i++) { const z = a.locator("#ger .zeile", { hasText: "Ben" }).locator("button"); await z.click(); } await warte(a, "Gerät entfernt"); await v.reload(); await warte(v, "Einladungscode bist du dabei");
assert.deepEqual(fehler, []); await b.close(); srv.close(); console.log("Oberfläche: alles grün");
