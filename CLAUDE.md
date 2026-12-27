# BVB-Karten

Web-App für die Dauerkarten des Nutzers (Deutsch, Du-Form, keine Fachsprache ohne Erklärung). Aufbau wie `rizziapps/listen`:
GitHub Pages + eigener Cloudflare-Worker mit D1. **Läuft ohne Claude** (vom Nutzer, 26.12.2026): nichts einbauen, was ein Claude-Konto,
ein Artefakt oder eine geplante Claude-Aufgabe braucht. **Nie Namen, Telefonnummern, Ticket-Links oder Sicherungen committen.**

- `index.html`: ganze App, kein Build. `WORKER_URL` und `FASSUNG` oben im Skript; `FASSUNG` bei jeder Änderung hochzählen: Daran erkennt eine offene App die neue Fassung und lädt sich selbst neu (`fassungPruefen`).
- `worker/worker.js`: Server. Geändert → der Nutzer muss ihn bei Cloudflare neu einfügen (`GET /` zeigt `fassung`). Einrichten: `worker/ANLEITUNG.md`.
- `sw.js`: offline und Mitteilungen. Neue Dateien → `DATEIEN` und `SPEICHER` hochzählen. Cache nur mit Vorsilbe `bvb-` (Herkunft mit anderen Apps geteilt).
- `bilder/logos.webp`: 13×13-Tafel, Reihenfolge = `NAMES` in `index.html`. Fehlt ein Logo, zeigt die App ein Kürzel.
- Bereiche unten (`#tabs`, `zeige()`): Dauerkarte, Wer wie oft, Fanclub (nur Besitzer: an welchen Tagen der Beitrag bezahlt wurde, dazu Webseite und Gruppen; Gruppen-Links sind vertraulich und liegen in `links/gruppe-<club>` (WhatsApp) und `links/signal-<club>`, nie im Code; geänderte Webseite/Instagram in `links/web-…` und `links/insta-…`, Vorgabe in `CLUBS`; Signal geht bei geschlossener App nur auf, ohne die Gruppe zu öffnen, `sgnl:` half auch nicht (der Nutzer lässt es so); `CLUBS` in `index.html`), Einstellungen. Eine Mitteilung öffnet immer die Dauerkarte.
- Rollen: `alles` (Besitzer) und `mit` („Nur anschauen“, vom Nutzer so gewollt: ändert nichts, sieht keine Kontakte, Ticket-Links, Fanclubs; der Server setzt es durch).
- Spielplan: OpenLigaDB `bl1` und `ucl`, laufende und nächste Saison. ids: `bl15`, `cl08` für 2026/27, danach `bl2027-15`.
  `src` = letzter Stand der Quelle; nur wenn der sich ändert, wird überschrieben, von Hand Geändertes bleibt. `meta/sync.known`: Gelöschtes kommt nicht wieder.
  Alle Spiele eines Spieltags zur selben Zeit = noch nicht angesetzt (`fixed:false`, gemeint ist das Wochenende).
- Kein „Spiel hinzufügen“ (vom Nutzer, 26.12.2026): nur offizielle Spiele aus dem Spielplan. DFB-Pokal wird nicht abgeholt.
- Mitteilungen: Termin geändert oder festgelegt, neue Spiele, **28 Tage vorher noch niemand eingeteilt** (einmal je Spiel).
- „Schlacke“ statt Schalke ist Absicht (stand so in der Excel des Nutzers).

Tests vor jedem Push: `node test/worker.mjs` und `node test/oberflaeche.mjs` (Playwright, echter Worker-Code gegen nachgebautes D1).
