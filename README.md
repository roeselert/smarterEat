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

Für Tests unter einem Unterpfad (analog zu GitHub Pages `/smarter-eat/`) wird im Test-Setup `tests/static-server.mjs` verwendet (Tester-eigener Code). Alle Laufzeit-URLs in `index.html`, `manifest.webmanifest`, `sw.js` und den ES-Modulen sind relativ, damit die App sowohl unter `/` als auch unter einem Unterpfad funktioniert. Für die lokale Cloudflare-Vorschau staged `npm run stage:site` die Laufzeitdateien nach `_site` und `npm run preview:cloudflare` startet `wrangler dev` (siehe Deployment).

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

## Deployment (GitHub Pages und Cloudflare Workers)

Die App wird über zwei statische Ziele ausgeliefert, die beide denselben, ausschließlich für die Laufzeit bestimmten `_site`-Ordner verwenden. Beide Deployment-Workflows rufen denselben Staging-Befehl `npm run stage:site` (`scripts/stage-site.mjs`, nur Node-Built-ins) auf, der `_site` sauber neu erzeugt, veraltete Dateien entfernt und bei fehlenden Pflichtdateien mit Fehler abbricht, ohne eine frühere gültige Version zu beschädigen. `_site` enthält **nur**:

- `index.html`
- `manifest.webmanifest`
- `sw.js`
- `_headers`
- `styles/`
- `icons/`
- `src/`
- `vendor/`

Tests, Docs, `package.json`, `package-lock.json`, Workflows, `scripts/`, `wrangler.jsonc` und `node_modules/` werden nie ausgeliefert. `_headers` ist keine Laufzeitdatei der App, wird nicht von `sw.js` vorab gecacht und ist nicht in `PRECACHE_URLS`; `CACHE_VERSION` bleibt deshalb bei `'v9'`.

### GitHub Pages

`.github/workflows/pages.yml` läuft bei Push auf `main` und manuellem Dispatch, führt nach erfolgreichem `npm run check` `npm run stage:site` aus, lädt `_site` als Pages-Artefakt hoch und veröffentlicht über `actions/deploy-pages`. Die App läuft unter dem Unterpfad `https://<user>.github.io/smarter-eat/`; alle Laufzeit-URLs sind relativ. GitHub Pages wertet `_headers` nicht aus (`_site/_headers` wird dort nur als inerte Datei veröffentlicht); auf Pages gilt weiterhin ausschließlich die CSP-Meta in `index.html` sowie die Standard-Header des statischen Hosts. Da Routen nur im Speicher gehalten werden (keine History-API-Tiefenpfade), sind keine Server-Rewrites nötig.

### Cloudflare Workers

Das zweite Ziel ist ein reiner Static-Assets-Worker ohne eigenen Worker-Handler, ohne Backend, ohne KI-Proxy und ohne Bindings oder Routen. `wrangler.jsonc` definiert den Worker `smarter-eat` (gültiges JSON, `./_site`, `assets.html_handling: "none"`, `assets.not_found_handling: "single-page-application"`, `workers_dev: true`). Die App wird standardmäßig unter `https://smarter-eat.<subdomain>.workers.dev/` (Wurzel-Origin) ausgeliefert; ein eigenes Domain- oder Routen-Setup ist nicht konfiguriert.

`.github/workflows/cloudflare.yml` läuft bei Push auf `main` und manuellem `workflow_dispatch`, hat nur `contents: read`, führt `npm ci`, die Playwright-Chromium-Installation und `npm run check` aus, staged mit `npm run stage:site` und deployt anschließend mit `cloudflare/wrangler-action@v3` (`command: deploy`, `packageManager: npm`). Die Action verwendet die exakt gepinnte Wrangler-DevDependency (`wrangler` 4.x, kein separates `wranglerVersion`-Input). Benötigte GitHub-Repository- bzw. Environment-Secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

Secrets werden nie ausgegeben, geloggt oder in Dateien/URLs geschrieben; fehlende oder falsch berechtigte Secrets lassen den Deploy-Job sichtbar fehlschlagen. `_headers` wird von Cloudflare Workers Static Assets ausgewertet und auf statische Antworten angewendet:

- Für alle Pfade (`/*`): `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'` (nur als HTTP-Header, da `frame-ancestors` in Meta-CSP ignoriert wird) und eine restriktive `Permissions-Policy` (`accelerometer=(), camera=(), geolocation=(), gyroscope=(), magnetometer=(), microphone=(), payment=(), usb=()`). Die bestehende CSP-Meta in `index.html` bleibt unverändert; beide Policies gelten additiv.
- `Cache-Control: no-cache` für `/`, `/index.html`, `/manifest.webmanifest` und `/sw.js`.

Die HTTP-`no-cache`-Regeln stellen sicher, dass Browser `sw.js`, `index.html` und `manifest.webmanifest` revalidieren. Die Service-Worker-Cache-first-Strategie bleibt davon unberührt: Bei Änderungen an Laufzeitdateien muss weiterhin `CACHE_VERSION` in `sw.js` erhöht und `PRECACHE_URLS` gepflegt werden; `_headers` ersetzt diesen Mechanismus nicht.

### Lokale Vorschau und lokaler Deploy

```bash
npm run stage:site                 # erzeugt sauberes _site inklusive _headers
npm run preview:cloudflare         # stage:site + wrangler dev (lokal, ohne Cloudflare-Zugangsdaten)
npm run deploy:cloudflare          # stage:site + wrangler deploy (benötigt Betreiber-Zugangsdaten)
npm run deploy:cloudflare:dry-run  # optional: lokale Konfigurationsprüfung ohne Upload
```

Für einen lokalen Deploy müssen `CLOUDFLARE_API_TOKEN` und `CLOUDFLARE_ACCOUNT_ID` in der Shell-Umgebung gesetzt sein; die Werte gehören nicht ins Repository. `.wrangler/` (lokaler Wrangler-Zustand) und `.dev.vars` sind in `.gitignore`. Es gibt weiterhin **keinen** Build-Schritt, keine Laufzeit-Abhängigkeiten (`dependencies` bleibt leer) und keinen Bundler; `wrangler` ist ausschließlich Development-/CI-Werkzeug. Nach einem Cloudflare-Deploy können die Header mit `curl -I` auf `/`, `/index.html`, `/manifest.webmanifest` und `/sw.js` geprüft werden; `/index.html` muss ohne Redirect `200` liefern.

Die beiden Ziele sind unterschiedliche Origins. Lokale Daten in PGlite/IndexedDB sind origin-gebunden: Ein Wechsel zwischen GitHub Pages (`/smarter-eat/`) und Cloudflare Workers (`workers.dev`) zeigt getrennte lokale Datenbanken. Zur Übertragung dient die vorhandene Sicherung (Export/Import) in den Einstellungen; es gibt keine automatische Synchronisation zwischen den Zielen.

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

**Wichtig:** Bei jeder Änderung an Laufzeitdateien (`index.html`, `manifest.webmanifest`, `styles/`, `icons/`, `src/`, `vendor/`) muss `CACHE_VERSION` in `sw.js` erhöht werden (z. B. von `'v8'` auf `'v9'`; aktuelle Cache-Version ist `'v9'` / `smarter-eat-shell-v9`). Ebenso müssen neue Laufzeitdateien in `PRECACHE_URLS` aufgenommen werden. Durch die cache-first-Strategie und die Bereinigung alter Cache-Namen beim Aktivieren erhalten Clients sonst weiterhin die alte Version. Neue Service-Worker-Versionen rufen `skipWaiting()` und `clients.claim()` auf; ein Hinweis auf eine neue Version wird in der App nicht-intrusiv angezeigt. Auf Cloudflare ergänzt `_headers` für `/`, `/index.html`, `/manifest.webmanifest` und `/sw.js` die HTTP-Revalidierung (`Cache-Control: no-cache`), ersetzt aber nicht das Erhöhen von `CACHE_VERSION`; `_headers` ist nicht Teil von `PRECACHE_URLS` und wird vom Service Worker nicht gecacht.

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

Die App wird als statische Dateisammlung über GitHub Pages und Cloudflare Workers ausgeliefert. Ein Rollback entspricht dem erneuten Deploy eines früheren Commits über den jeweiligen Workflow (Push eines Revert-Commits oder `workflow_dispatch`) oder bei Cloudflare zusätzlich einem Wrangler-Versions-Rollback (`wrangler rollback`). Lokale Browserdaten bleiben je Origin erhalten; ein Deployment-Rollback verursacht keinen Schema-Downgrade. Bei Wiederherstellung einer älteren Laufzeitversion gelten weiterhin die Hinweise zu `CACHE_VERSION` und „Cache leeren und neu laden“. Schema-Migrationen sind versioniert; aktueller Stand ist Schema v3 (Migration v3). Die Foto-Erfassung ist rein flüchtig und benötigt keine Schema- oder Backup-Änderung; erfolgreiche Foto-Durchläufe werden als gewöhnliche Text-Chat-Nachrichten, Durchläufe und Vorschläge gespeichert. Künftige Änderungen sollten additiv als neue Migrationsversion erfolgen. Downgrades nach einer neueren Schemaversion werden im MVP nicht unterstützt; ältere App-Versionen (Schema v2) exportieren/importieren nur Schema 2 und ignorieren die neuen Tabellen, während Schema-2-Sicherungen von der aktuellen Version weiterhin importiert werden können.

Bekannte Einschränkung (Assumption A4): Es wird eine einzelne PGlite-Verbindung / ein aktiver Tab angenommen; gleichzeitige Schreibzugriffe mehrerer Tabs werden im MVP nicht unterstützt.
