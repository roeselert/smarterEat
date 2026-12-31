# smarterEat

smarterEat ist eine deutschsprachige, browser-only Progressive Web App (PWA) für persönliches Kalorien-Tracking. Die App besteht aus handgeschriebenem statischem HTML, CSS und nativen ES-Modulen – **ohne Produktions-Build, Bundler oder Transpiler**. Alle Daten bleiben lokal in einer vendorierten PGlite-Datenbank (IndexedDB) auf dem Gerät.

## Funktionen

- Ein lokales Profil (Geschlecht, Alter, Größe, Gewicht, optionale Zielanpassung) mit Mifflin-St-Jeor-Grundumsatz.
- Heutige Ansicht mit Ampel (Grün/Gelb/Rot), Rest-Budget, Tagesbudget, Verbrauch, Grundumsatz, Bewegung, Aufnahme und Zielanpassung.
- Optionale, KI-generierte Kalorien-Empfehlung in der Heute-Ansicht: In den Einstellungen im Abschnitt „Kalorien-Empfehlung“ kann die Anzeige per Schalter (standardmäßig aus) aktiviert werden. Ist der Schalter aktiv, wird für eine hochkalorische Mahlzeit (ab 500 kcal) automatisch und nicht blockierend eine deutschsprachige Empfehlung zur Kalorienreduktion über den konfigurierten OpenAI-kompatiblen KI-Anbieter erzeugt (nur Beschreibung und kcal der Mahlzeit; keine Profildaten, kein Chat-Verlauf, kein Tagesbudget). Die Empfehlung wird pro Tag und Mahlzeit-Snapshot lokal zwischengespeichert und nur bei geändertem Snapshot neu erzeugt; sie erscheint ausschließlich in der Heute-Ansicht (nicht bei vergangenen Tagen). Es gibt keinen deterministischen Ersatztext und keine Fehleranzeige: Ohne KI-Konfiguration, offline oder bei Fehlern bleibt die Empfehlung leer.
- KI-Chat (nur heute) gegen einen OpenAI-kompatiblen `POST <baseUrl>/chat/completions`-Endpunkt; Standard-Basis-URL ist `https://router.huggingface.co/v1`.
- Optionale Mahlzeiten-Erfassung per Foto im KI-Chat der Heute-Ansicht: über „Foto hinzufügen“ öffnet sich auf Mobilgeräten die Kamera bzw. auf dem Desktop die Dateiauswahl (`accept="image/*"`, `capture="environment"`). Ausgewählte JPEG-, PNG- oder WebP-Bilder (maximal 10 MB) werden lokal geprüft und für die Vorschau auf höchstens 1024 px verkleinert; ein Datenschutz-/Modellhinweis weist darauf hin, dass das Foto an den konfigurierten KI-Anbieter gesendet und nicht lokal gespeichert wird und das Modell Bilder unterstützen muss. Bei aktiver Foto-Vorschau sendet der gemeinsame Button „Senden“ das Foto mit optionalem Text (aus dem Nachrichtenfeld) an den konfigurierten KI-Endpunkt; ohne Foto-Vorschau sendet „Senden“ wie gewohnt nur den Text. Um ohne Foto zu senden, muss die Vorschau zuerst über „Foto entfernen“ verworfen werden. Vorherige Ansicht/Entfernen oder Neuladen löst keine Anfrage aus. Fotos werden nie in PGlite, IndexedDB, Cache Storage oder Sicherungen geschrieben; gespeichert werden nur die resultierenden Textnachrichten, Chat-Durchläufe und Vorschläge. Manuelle Fallback- und Vergangenheitsformulare bleiben textbasiert.
- Klärungsfragen und Vorschläge mit verpflichtender Prüfung/Bestätigung vor dem Speichern; lokale Chat-Historie und offene Vorschläge.
- Manuelle Erfassung für heute als Fallback, wenn die KI nicht konfiguriert, offline oder fehlgeschlagen ist; kein automatischer Retry und keine Hintergrund-Queue.
- Chat-Verlauf löschen in der Heute-Ansicht: löscht sofort alle angezeigten `chat_message`-Nachrichten, bewahrt aber Durchläufe, Vorschläge, Tages-Einträge, Profil und KI-Konfiguration.
- Verlauf vergangener Tage mit Datumseingabe und vollständiger manueller Nachbearbeitung (Hinzufügen, Bearbeiten, Löschen); Tages-Snapshots bleiben für vergangene Tage unveränderlich.
- Einzelnen Eintrag eines vergangenen Tages nach heute übernehmen: Jeder Essens- und Bewegungseintrag im vergangenen Tag hat die Aktion „Nach heute übernehmen“, die genau diesen Eintrag sofort ohne Rückfrage als neuen manuellen Eintrag (`source = 'manual'`) mit gleicher Beschreibung und gleichem kcal-Wert an die heutigen Einträge anhängt (Duplikate erlaubt); vorhandene heutige Einträge sowie der Quelltag mit seinem Eintrag und unveränderlichen Snapshot bleiben unverändert, und das heutige Budget wird aus dem aktuellen Profil und der aktuellen Zielanpassung aktualisiert. Die Rückmeldung (Erfolg oder Fehler) zum Übernehmen erscheint oberhalb der Eintragslisten des vergangenen Tages.
- Installierbare PWA mit Service Worker für Offline-Nutzung der App-Shell und lokaler Daten.
- Daten exportieren und importieren im Bereich „Daten“ der Einstellungen: vollständige lokale Sicherung als UTF-8-JSON-Datei (`smarter-eat-backup-YYYY-MM-DD.json`) ohne API-Token; der Import prüft die Datei vollständig, ersetzt nach ausdrücklicher Bestätigung alle Nutzerdaten atomar und lädt die App neu. Neue Sicherungen verwenden `schemaVersion: 3` und enthalten auch die Kalorien-Empfehlungseinstellung und zwischengespeicherte Empfehlungen; ältere Sicherungen mit `schemaVersion: 2` bleiben importierbar und übernehmen Standardwerte (Schalter aus, keine zwischengespeicherten Empfehlungen).
- App-Cache in den Einstellungen leeren und neu laden, um die aktuelle Version zu laden; PGlite-/IndexedDB-Daten bleiben dabei erhalten.

## Lokale Auslieferung (ohne Build)

Da die App aus statischen Dateien mit relativen URLs besteht, kann das Repository-Wurzelverzeichnis direkt mit einem beliebigen statischen HTTP-Server ausgeliefert werden, z. B.:

```bash
python3 -m http.server 8080
# im Browser öffnen: http://localhost:8080/
```

Für Tests unter einem Unterpfad (analog zu GitHub Pages `/smarter-eat/`) wird im Test-Setup `tests/static-server.mjs` verwendet (Tester-eigener Code). Alle Laufzeit-URLs in `index.html`, `manifest.webmanifest`, `sw.js` und den ES-Modulen sind relativ, damit die App sowohl unter `/` als auch unter einem Unterpfad funktioniert.

Es gibt **keinen** Build-Schritt und keine Laufzeit-Abhängigkeiten (`dependencies` in `package.json` ist leer). `devDependencies` dienen ausschließlich Entwicklung, Tests, Linting und CI.

## Tests und Qualitätsprüfungen

Die Testkonfigurationen und Tests liegen unter `tests/` (Tester-Eigentum). Die npm-Skripte referenzieren:

- `tests/vitest.config.js` – Unit-Tests (Vitest, Coverage-Schwelle ≥ 80 % Zeilen für Control-/Entity-Module)
- `tests/playwright.config.js` – E2E-Tests (Playwright Chromium, statischer Server unter `/smarter-eat/`)

Befehle (Node ≥ 20, empfohlen Node 22):

```bash
npm ci
npm run lint          # ESLint (Flat Config, verbietet u. a. innerHTML/eval)
npm run duplication   # jscpd in src/ (Schwelle ≤ 5 %)
npm run test:unit     # Vitest Unit-Tests
npm run test:e2e      # Playwright E2E-Tests
npm audit --omit=dev --audit-level=high
npm run check         # lint + duplication + unit + e2e + audit (CI-Gate)
```

CI (`.github/workflows/ci.yml`) führt diese Prüfungen auf Node 22 auf Push/PR aus. Zusätzlich sind CodeQL (`.github/workflows/codeql.yml`) und Dependabot (`.github/dependabot.yml`, npm + GitHub Actions) konfiguriert.

### Git-Hooks

Optional kann der lokale Pre-Commit-Hook aktiviert werden:

```bash
git config core.hooksPath .githooks
```

Der Hook führt `npm run lint` und `npm run duplication` aus. Die CI bleibt die maßgebliche Qualitätsinstanz.

## Deployment auf GitHub Pages

`.github/workflows/pages.yml` baut nach erfolgreichem `npm run check` ein `_site`-Verzeichnis, das **nur** die Laufzeitdateien enthält:

- `index.html`
- `manifest.webmanifest`
- `sw.js`
- `styles/`
- `icons/`
- `src/`
- `vendor/`

Anschließend wird `_site` über GitHub Pages veröffentlicht. Die App funktioniert dadurch auch unter einem Unterpfad wie `https://<user>.github.io/smarter-eat/`. Da Routen nur im Speicher gehalten werden (keine History-API-Tiefenpfade), sind keine Server-Rewrites nötig.

## PGlite-Vendoring und Aktualisierung

PGlite wird nicht zur Laufzeit von einem CDN geladen, sondern vollständig unter `vendor/pglite/` mitgeliefert:

- **Version:** `@electric-sql/pglite@0.6.4` (siehe `vendor/pglite/VERSION.txt`)
- **Inhalt:** Browser-ESM-Distribution (`index.js`, `pglite.js`, `initdb.js`, `templating.js`, `chunk-*.js`), `pglite.wasm`, `initdb.wasm`, `pglite.data` sowie `LICENSE`.
- **Laden:** `src/smarter-eat/local-store/boundary/pglite-loader.js` importiert `../../../../vendor/pglite/index.js` relativ; PGlite löst WASM-/Datenpfade relativ zu `import.meta.url` auf.
- **Persistenz:** `new PGlite('idb://smarter-eat')` über `local-store`.

### PGlite aktualisieren

1. Neue Version von `@electric-sql/pglite` installieren (gleiche Version in `package.json` `devDependencies` pinnen).
2. Den kompletten Browser-ESM-Build aus `node_modules/@electric-sql/pglite/dist/` kopieren: `index.js`, `pglite.js`, `initdb.js`, `templating.js`, alle referenzierten `chunk-*.js`, `pglite.wasm`, `initdb.wasm`, `pglite.data` und `LICENSE`. Keine `.map`-Dateien oder nicht referenzierten Zusatzpakete werden benötigt.
3. `vendor/pglite/VERSION.txt` mit der neuen Version aktualisieren.
4. Sicherstellen, dass alle neuen/entfernten Vendoring-Dateien in `PRECACHE_URLS` in `sw.js` eingetragen sind.
5. `npm run check` und den Offline-/Reload-E2E-Test ausführen. Die CSP in `index.html` enthält `'wasm-unsafe-eval'` für WebAssembly.

## Service Worker und Cache-Versionierung

`sw.js` verwendet eine cache-first-Strategie für gleich-originige GET-Anfragen der App-Shell und fällt bei Navigationen auf `index.html` zurück. Nicht-GET-Anfragen (insbesondere KI-`POST`s), cross-origin Anfragen und `/chat/completions` werden **nie** abgefangen oder gecacht. Die Vorschau-Liste (`PRECACHE_URLS`) wird beim Install atomar über `cache.addAll` vorab gecacht.

**Wichtig:** Bei jeder Änderung an Laufzeitdateien (`index.html`, `manifest.webmanifest`, `styles/`, `icons/`, `src/`, `vendor/`) muss `CACHE_VERSION` in `sw.js` erhöht werden (z. B. von `'v8'` auf `'v9'`; aktuelle Cache-Version ist `'v9'` / `smarter-eat-shell-v9`). Ebenso müssen neue Laufzeitdateien in `PRECACHE_URLS` aufgenommen werden. Durch die cache-first-Strategie und die Bereinigung alter Cache-Namen beim Aktivieren erhalten Clients sonst weiterhin die alte Version. Neue Service-Worker-Versionen rufen `skipWaiting()` und `clients.claim()` auf; ein Hinweis auf eine neue Version wird in der App nicht-intrusiv angezeigt.

Hinweis: Beim allerersten Besuch kann der Service Worker noch nicht offline dienen; erst nach erfolgreichem Laden und Aktivierung sind App-Shell und lokale Daten offline verfügbar.

## Datenschutz und Sicherheit

- **Lokal-only:** Profil, Tage, Einträge, Chat-Verlauf, Vorschläge, App-Einstellungen, zwischengespeicherte Kalorien-Empfehlungen und KI-Konfiguration werden ausschließlich lokal in PGlite/IndexedDB gespeichert. Es gibt keine Server-Backend-, Konto-, Analytics-, CDN- oder Font-Aufrufe.
- **Einzige externe Kommunikation:** explizite KI-Anfragen (Chat, Foto und optionale Kalorien-Empfehlung) an die in den Einstellungen konfigurierte Basis-URL (`POST <baseUrl>/chat/completions`) mit `Authorization: Bearer <token>`. Bei aktivierter Kalorien-Empfehlung werden dafür ausschließlich Beschreibung und kcal der qualifizierenden Mahlzeit (ab 500 kcal) gesendet; Profil, Chat-Verlauf und Tagesbudget werden nicht übermittelt. Ohne KI-Konfiguration, offline oder bei einem Fehler wird keine Empfehlung angezeigt und nichts zwischengespeichert.
- **Token:** wird nur in `inference_config` in PGlite gespeichert, als Passwortfeld eingegeben und nie vorbefüllt, nicht geloggt, nicht in URLs/localStorage/Service-Worker-Cache geschrieben und nach dem Speichern nicht in der DOM angezeigt.
- **Foto-Erfassung:** Fotos bleiben flüchtig. Sie werden nur im Speicher und als `data:`-URL in der aktiven Vorschau gehalten, nie in PGlite/IndexedDB/localStorage/sessionStorage/Cache Storage/Sicherungen oder Logs geschrieben und nach Erfolg, Entfernen, Verlassen der Ansicht oder Neuladen verworfen. Eine Netzwerkanfrage mit dem Foto erfolgt ausschließlich nach ausdrücklichem Klick auf „Senden“ bei aktiver Foto-Vorschau an den konfigurierten `POST <baseUrl>/chat/completions`-Endpunkt; gespeichert werden nur die Textnachricht (Beschriftung oder `Foto`), die KI-Antwort und ggf. der Vorschlag. Die Vorschau nutzt eine `data:`-URL (`img-src 'self' data:`); CSP bleibt unverändert, es werden keine `blob:`-URLs erzeugt. Das Modell muss Bilder unterstützen.
- **XSS-Schutz:** Alle Nutzer- und Provider-Texte werden über `textContent`/DOM-Knoten gerendert; `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` und `new Function` sind per ESLint-Regeln untersagt. `index.html` enthält eine strikte CSP-Meta ohne Inline-Skripte/-Styles.
- **SQL-Injektion:** Alle Laufzeitabfragen verwenden `$1..$n`-Platzhalter mit Parameter-Arrays über `local-store`; Schema-DDL besteht aus statischen Konstanten.
- **Cache leeren / Chat-Verlauf löschen:** In den Einstellungen leert „Cache leeren und neu laden“ die App-Shell-Caches (Präfix `smarter-eat-shell-`) und lädt die App neu, ohne PGlite-/IndexedDB-Daten zu verändern. In der Heute-Ansicht löscht „Chat-Verlauf löschen“ nur die angezeigten Chat-Nachrichten (`chat_message`); Durchläufe, Vorschläge, Tages-Einträge, Profil und KI-Konfiguration bleiben erhalten.
- **Sicherung und Wiederherstellung:** In den Einstellungen im Bereich „Daten“ kannst du alle lokal gespeicherten Daten als UTF-8-JSON-Sicherung exportieren und eine Sicherung wieder importieren. Die Sicherung enthält Profil, Tage, Essens- und Bewegungseinträge, Chat-Nachrichten, Chat-Durchläufe, Vorschläge, Vorschlagseinträge, Basis-URL und Modell der KI-Konfiguration sowie die App-Einstellung und zwischengespeicherte Kalorien-Empfehlungen (unverschlüsselt als Nutzerdaten); der API-Token und interne `schema_migration`-Einträge werden nie exportiert. Neue Sicherungen verwenden `schemaVersion: 3`; Sicherungen mit `schemaVersion: 2` bleiben importierbar und setzen die Kalorien-Empfehlung auf „aus“ mit leerem Empfehlungs-Cache. Ein Import ersetzt nach ausdrücklicher Bestätigung alle vorhandenen Nutzerdaten atomar in einer PGlite-Transaktion, behält den aktuell gespeicherten API-Token unverändert bei (auf einem frischen Gerät bleibt er leer) und lädt die App neu. Auf einem anderen Gerät muss der Token nach dem Import erneut in den Einstellungen eingegeben werden. Die Sicherungsdateien sind unverschlüsseltes JSON mit privaten Daten und sollten sicher aufbewahrt werden. Zum Zurücksetzen auf einen leeren Stand kann eine Sicherung ohne Profil importiert oder alternativ alle Browser-Website-Daten gelöscht werden.

## Architekturüberblick (BCE)

Die Geschäftslogik ist nach Boundary-Control-Entity (BCE) in Business Components unter `src/smarter-eat/` gegliedert:

| Business Component | Verantwortung |
| --- | --- |
| `profile` | Profil, Validierung, Mifflin-St-Jeor-Grundumsatz, Zielanpassung, Profil-Snapshot |
| `inference-settings` | Lokale KI-Konfiguration (Basis-URL, Token, Modell), Normalisierung, Konfiguriert-Status |
| `daily-log` | Tage, Einträge, Summen, Budget, Ampel, Tages-/Verlaufs-/Tagesansicht |
| `chat-nutrition` | Heutiger KI-Chat, Prompt/Parser, Inferenz-Client, optionale Foto-Erfassung (flüchtige Vorschau/Verarbeitung, multimodale Anfrage), Vorschlagsprüfung, Retry-/Fallback-Lebenszyklus |
| `calorie-recommendation` | Optionale KI-Kalorienempfehlung: Einstellungsschalter, qualifizierende Mahlzeit, Prompt/Parser-Vertrag, Tages-/Mahlzeit-Cache in PGlite, Anzeige in der Heute-Ansicht |
| `data-backup` | Versioniertes Sicherungsformat (Schema 3 mit Schema-2-Kompatibilität), Export-/Import-Validierung, atomarer Datenaustausch mit Token-Erhalt und Sequenz-Reset |
| `local-store` | PGlite-Loader, Datenbankadapter, versionierte Migrationen (Schema v3) |
| `app-shell` | Bootstrap, In-Page-Navigation, Komposition der Ansichten, PWA-/Online-Registrierung |

Dateien liegen jeweils unter `src/smarter-eat/<bc>/{boundary,control,entity}/`. Regeln: Boundaries rufen nur eigene Controls auf; Entities enthalten keine Protokoll-/UI-Belange; Benutzereingaben werden vor SQL immer über Parameter gebunden. Das Schema umfasst `profile`, `inference_config`, `app_settings`, `calorie_recommendation`, `day`, `food_entry`, `movement_entry`, `chat_message`, `chat_turn`, `food_proposal`, `proposal_item` und `schema_migration`. Migration v2 macht `chat_turn.user_message_id` nullable mit `ON DELETE SET NULL`, sodass das Löschen des Chat-Verlaufs Durchläufe und Vorschläge erhält. Migration v3 ergänzt additiv `app_settings` (Schalter für die Kalorien-Empfehlung, standardmäßig `false`) und `calorie_recommendation` (ein zwischengespeicherter Empfehlungsdatensatz pro Tag mit Mahlzeit-Snapshot und Text, per Fremdschlüssel an `day` gebunden).

## Rollback / Betrieb

Die App wird als statische Dateisammlung über GitHub Pages ausgeliefert; ein Rollback entspricht dem erneuten Deploy eines früheren Commits. Lokale Browserdaten bleiben dabei erhalten. Schema-Migrationen sind versioniert; aktueller Stand ist Schema v3 (Migration v3). Die Foto-Erfassung ist rein flüchtig und benötigt keine Schema- oder Backup-Änderung; erfolgreiche Foto-Durchläufe werden als gewöhnliche Text-Chat-Nachrichten, Durchläufe und Vorschläge gespeichert. Künftige Änderungen sollten additiv als neue Migrationsversion erfolgen. Downgrades nach einer neueren Schemaversion werden im MVP nicht unterstützt; ältere App-Versionen (Schema v2) exportieren/importieren nur Schema 2 und ignorieren die neuen Tabellen, während Schema-2-Sicherungen von der aktuellen Version weiterhin importiert werden können.

Bekannte Einschränkung (Assumption A4): Es wird eine einzelne PGlite-Verbindung / ein aktiver Tab angenommen; gleichzeitige Schreibzugriffe mehrerer Tabs werden im MVP nicht unterstützt.
