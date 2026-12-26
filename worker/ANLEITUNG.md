# Server einrichten (Cloudflare), einmalig, etwa 10 Minuten

Genau wie bei der Listen-App, mit anderen Namen. Kostenlos im Gratis-Tarif.

1. **Datenbank:** Cloudflare → **Storage & Databases → D1 SQL Database** → **Create** → Name `bvb-karten-daten` → **Create**.
   Tabellen legt der Server selbst an.
2. **Worker:** **Compute (Workers) → Workers & Pages** → **Create** → **Worker** („Start with Hello World“) → Name `bvb-karten` → **Deploy**.
   Dann **Edit code** → alles löschen → den ganzen Inhalt von [`worker/worker.js`](worker.js) einfügen (oben rechts „Copy raw file“) → **Deploy**.
3. **Datenbank verbinden:** im Worker → **Settings → Bindings → Add → D1 database** → Variable name **`DB`** (groß) → Datenbank `bvb-karten-daten` → **Deploy**.
4. **Zeitplan:** im Worker → **Settings → Trigger Events → Add → Cron Triggers** → `0 * * * *` (stündlich) → **Add**.
   Der Server arbeitet damit einmal am Tag ab 10 Uhr; fällt die Quelle aus, versucht er es jede Stunde wieder.
5. **Prüfen:** https://bvb-karten.rjtp6r9s9h.workers.dev/ öffnen. Dort muss `"db":true` stehen. `"db":false` → Schritt 3 prüfen.
6. **Gleich danach die App öffnen und deinen Namen eingeben.** Das erste Gerät bekommt vollen Zugriff; danach geht es nur noch mit Einladungscode.

## Später

- **Neue Fassung:** Schritt 2 ab „Edit code“ wiederholen. Die Daten bleiben.
- **Alle Geräte mit vollem Zugriff verloren:** D1 → `bvb-karten-daten` → **Console** → `DELETE FROM geraete;` → App öffnen und neu einrichten.
  Spiele und Personen bleiben. Besser vorher ein zweites Gerät mit vollem Zugriff verbinden.

## Was wo liegt

- Im Repo: nur der Programmcode. In der Datenbank: Spiele, Namen, Kontakte, Ticket-Links, Abos für Mitteilungen.
- Der Schlüssel jedes Geräts liegt dort nur als Prüfsumme. Ticket-Links löscht der Server nach dem Spiel.
