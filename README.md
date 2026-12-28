---
title: smarterEat
emoji: 🥗
colorFrom: green
colorTo: blue
sdk: static
app_file: dist/index.html
app_build_command: npm ci --include=dev && npm run check:space
hf_oauth: true
hf_oauth_expiration_minutes: 480
hf_oauth_scopes:
  - inference-api
---

# smarterEat

smarterEat ist eine deutschsprachige, browser-only Progressive Web App (PWA) für persönliches Kalorien-Tracking. Die App besteht aus handgeschriebenem statischem HTML, CSS und nativen ES-Modulen – **ohne Bundler, Transpiler oder Laufzeit-Abhängigkeiten**. Sie läuft als **statischer Hugging Face Space**. Der Zugriff auf die App und die lokalen Datenbanken ist durch eine verpflichtende **Hugging-Face-Anmeldung (OAuth 2.0 Authorization Code + PKCE)** im Browser abgesichert. Alle Nutzerdaten bleiben lokal in einer vendorierten PGlite-Datenbank (IndexedDB) – pro Hugging-Face-Konto getrennt.

## Funktionen

- Verpflichtendes Login-Gate mit „Mit Hugging Face anmelden“ (Public-Client-PKCE, Scope `inference-api`); App und Datenbank werden erst nach erfolgreicher Anmeldung geladen.
- Pro Tab gültige Sitzung in `sessionStorage` (bis zum Ablauf des Tokens, max. 8 h laut Space-Konfiguration); neue Tabs oder abgelaufene Sitzungen erfordern eine erneute Anmeldung. Abmelden widerruft das Token bestmöglich und löscht die Sitzung.
- Ein lokales Profil je HF-Konto (Geschlecht, Alter, Größe, Gewicht, optionale Zielanpassung) mit Mifflin-St-Jeor-Grundumsatz.
- Heutige Ansicht mit Ampel (Grün/Gelb/Rot), Rest-Budget, Tagesbudget, Verbrauch, Grundumsatz, Bewegung, Aufnahme und Zielanpassung.
- Lokaler Reduktionshinweis nach hochkalorischen Mahlzeiten (ab 500 kcal): schlägt für das nächste Mal eine kleinere Portion oder eine kalorienärmere Alternative mit konkretem Einsparpotenzial vor.
- KI-Chat (nur heute) gegen die feste Hugging-Face-Router-URL `https://router.huggingface.co/v1/chat/completions`; authentifiziert mit dem Sitzungs-Token des angemeldeten HF-Kontos. In den Einstellungen wird nur das Modell gespeichert; Basis-URL und Token sind nicht mehr konfigurierbar.
- Klärungsfragen und Vorschläge mit verpflichtender Prüfung/Bestätigung vor dem Speichern; lokale Chat-Historie und offene Vorschläge.
- Manuelle Erfassung für heute als Fallback, wenn die KI nicht konfiguriert, offline oder fehlgeschlagen ist; kein automatischer Retry und keine Hintergrund-Queue. Ein HTTP 401 beendet die Sitzung nach dem Speichern des fehlgeschlagenen Durchlaufs und führt zurück zum Login-Gate; nach erneuter Anmeldung bleibt der Durchlauf erhalten.
- Chat-Verlauf löschen in der Heute-Ansicht: löscht sofort alle angezeigten `chat_message`-Nachrichten, bewahrt aber Durchläufe, Vorschläge, Tages-Einträge, Profil und KI-Konfiguration.
- Verlauf vergangener Tage mit Datumseingabe und vollständiger manueller Nachbearbeitung (Hinzufügen, Bearbeiten, Löschen); Tages-Snapshots bleiben für vergangene Tage unveränderlich.
- Installierbare PWA mit Service Worker für Offline-Nutzung der App-Shell und lokaler Daten (eine gültige Sitzung im selben Tab vorausgesetzt).
- Daten exportieren und importieren im Bereich „Daten“ der Einstellungen: vollständige lokale Sicherung als UTF-8-JSON-Datei (`smarter-eat-backup-YYYY-MM-DD.json`) ohne API-Token und ohne Basis-URL; die Sicherung enthält nur das gespeicherte KI-Modell, der Sitzungs-Token ist nicht Teil der Sicherung. Der Import prüft die Datei vollständig, ersetzt nach ausdrücklicher Bestätigung alle Nutzerdaten atomar und lädt die App neu.
- App-Cache in den Einstellungen leeren und neu laden, um die aktuelle Version zu laden; PGlite-/IndexedDB-Daten bleiben dabei erhalten.

## Lokale Auslieferung und Build

Die App besteht aus reinen statischen Laufzeitdateien mit relativen URLs. Es gibt **keinen** Produktions-Bundler und keine Laufzeit-Abhängigkeiten (`dependencies` in `package.json` ist leer). `devDependencies` dienen ausschließlich Entwicklung, Tests, Linting und den lokalen Build-Gates.

Für den Hugging Face Space kopiert `npm run build:space` (Node-Skript `scripts/build-space.js`, nur Node-Built-ins, exportierte Allowlist `RUNTIME_ENTRIES`) **nur** die Laufzeitdateien in `dist/`:

- `index.html`
- `manifest.webmanifest`
- `sw.js`
- `styles/`
- `icons/`
- `src/`
- `vendor/`

`npm run verify:space` (`scripts/verify-space.js`, nur Node-Built-ins plus `./build-space.js`) prüft anschließend, dass `dist/` exakt dieses Laufzeit-Inventar enthält, keine Nicht-Laufzeit- oder verbotenen Einträge (z. B. `docs/`, `tests/`, `scripts/`, `README.md`, `AGENT.md`, `package.json`, `package-lock.json`, Markdown- oder Testdateien) besitzt und die Space-Frontmatter in dieser `README.md` gültig ist. Bei Verstößen gibt das Skript eine deutsche Fehlermeldung auf `stderr` aus und endet mit Exit-Code 1.

`dist/` ist git-ignoriert sowie von ESLint/jscpd ausgeschlossen. Der Space verwendet `sdk: static`, `app_file: dist/index.html` und `app_build_command: npm ci --include=dev && npm run check:space`. Da Hugging Face statische Spaces relativ zum Verzeichnis der `app_file` ausliefert, ist ausschließlich `dist/` über die App-URL erreichbar; Nicht-Laufzeitdateien werden weder kopiert noch ausgeliefert und liefern 404. Das vollständige Repository bleibt im Space-Repository, und die Quellsichtbarkeit auf dem Hugging-Face-Hub bleibt unverändert (bei öffentlichem Space sind Quellen, Docs und Tests dort weiterhin sichtbar).

Für lokale Entwicklung kann das Repository-Wurzelverzeichnis direkt mit einem beliebigen statischen HTTP-Server ausgeliefert werden, z. B.:

```bash
python3 -m http.server 8080
# im Browser öffnen: http://localhost:8080/
```

Für eine produktionsnahe lokale Vorschau dagegen `dist/` ausliefern, damit nur die Laufzeitdateien erreichbar sind:

```bash
npm run build:space
python3 -m http.server 8080 --directory dist
# im Browser öffnen: http://localhost:8080/
```

Für lokale Tests muss `window.huggingface.variables` mit einer `OAUTH_CLIENT_ID` und `OAUTH_SCOPES` (inklusive `inference-api`) bereitgestellt bzw. in E2E-Tests per `addInitScript` injiziert werden. Für Tests unter einem Unterpfad (analog zu `/smarter-eat/`) wird im Test-Setup `tests/static-server.mjs` verwendet (Tester-eigener Code). Alle Laufzeit-URLs in `index.html`, `manifest.webmanifest`, `sw.js` und den ES-Modulen sind relativ, damit die App sowohl unter `/` als auch unter einem Unterpfad funktioniert.

## Tests und Qualitätsprüfungen

Die Testkonfigurationen und Tests liegen unter `tests/` (Tester-Eigentum). Die npm-Skripte referenzieren:

- `tests/vitest.config.js` – Unit-Tests (Vitest, Coverage-Schwelle ≥ 80 % Zeilen für Control-/Entity-Module)
- `tests/playwright.config.js` – E2E-Tests (Playwright Chromium, statischer Server unter `/smarter-eat/`)

Befehle (Node ≥ 20, empfohlen Node 22):

```bash
npm ci --include=dev
npm run lint          # ESLint (Flat Config, verbietet u. a. innerHTML/eval)
npm run duplication   # jscpd in src/ (Schwelle ≤ 5 %)
npm run build:space   # kopiert nur Laufzeitdateien nach dist/
npm run verify:space  # prüft dist/-Inventar und Space-Frontmatter
npm run test:unit     # Vitest Unit-Tests
npm run check:space   # fast HF-Build-Gate: lint + duplication + unit + build + verify
npm run test:e2e      # Playwright E2E-Tests (nur lokal/Pre-Push, Chromium nötig)
npm audit --omit=dev --audit-level=high
npm run check         # vollständiges lokales Gate: check:space + e2e + audit
```

Der Hugging Face Space baut mit `app_build_command: npm ci --include=dev && npm run check:space` und führt damit das schnelle Gate (`lint`, `duplication`, `test:unit`, `build:space`, `verify:space`) als maßgebliche Remote-Qualitätsinstanz aus. Schlägt ein Schritt fehl, schlägt der Space-Build fehl und es wird keine neue Build-Ausgabe veröffentlicht. Playwright-E2E und `npm audit` laufen bewusst nicht im HF-Build-Job, sondern im vollständigen lokalen Gate `npm run check` (manuell und über den Pre-Push-Hook).

Remote-CodeQL-SAST und Dependabot-Abhängigkeitsaktualisierungen wurden entfernt und durch keinen anderen Remote-Dienst ersetzt. Lokale Kontrollen bleiben erhalten: ESLint inkl. Unsafe-DOM-/`eval`-Regeln, jscpd-Duplikationsschwelle, parametrisierte SQL-Abfragen, CSP in `index.html`, `npm audit --omit=dev --audit-level=high`, die eingecheckte `package-lock.json` sowie die Git-Hooks. Abhängigkeitsprüfungen (z. B. `npm audit`, `npm outdated`) und Lockfile-Aktualisierungen sind manuelle Maintainer-Aufgaben.

### Git-Hooks

Lokale Git-Hooks sind optional und können aktiviert werden:

```bash
git config core.hooksPath .githooks
```

- `.githooks/pre-commit` führt `npm run lint` und `npm run duplication` aus.
- `.githooks/pre-push` führt `npm run check` (`check:space`, Playwright-E2E, Production-Audit) aus.

Beide Hooks müssen ausführbar sein (`chmod +x`). Sie sind lokale Komfort-Gates und können umgangen werden (z. B. mit `--no-verify` oder ohne Hook-Konfiguration); das HF-Build-Gate `npm run check:space` bleibt die maßgebliche Remote-Qualitätsinstanz. Lokale E2E-Tests erfordern eine installierte Playwright-Chromium-Version; alternativ kann `npm run check` jederzeit manuell ausgeführt werden.

## Deployment auf einem statischen Hugging Face Space

Die YAML-Frontmatter am Anfang dieser `README.md` konfiguriert den Space:

- `sdk: static`, `app_file: dist/index.html`, `app_build_command: npm ci --include=dev && npm run check:space`
- `hf_oauth: true`, `hf_oauth_expiration_minutes: 480`, `hf_oauth_scopes: [inference-api]`

Das Repository wird direkt im Hugging Face Space Git-Repository entwickelt und betrieben. Ein Push auf das Space-Repository startet den Hugging Face Build-Job, der `npm ci --include=dev && npm run check:space` ausführt. Dieses schnelle Gate prüft Lint, Duplikate, Unit-Tests, den Build nach `dist/` und das Laufzeit-Inventar/Frontmatter (`verify:space`). Bei einem Fehler schlägt der Build fehl und es wird keine neue Build-Ausgabe veröffentlicht; der Build-Log ist der Release-Nachweis. Nach erfolgreichem Gate veröffentlicht der Space ausschließlich `dist/`. Da Hugging Face relativ zum Verzeichnis der `app_file` ausliefert, sind Nicht-Laufzeitpfade wie `/docs/...`, `/tests/...`, `/scripts/...`, `/README.md`, `/AGENT.md`, `/package.json`, `/package-lock.json` und `/.githooks/...` über die App-URL nicht erreichbar und liefern 404; Laufzeitdateien unter `/`, `/index.html`, `/src/...`, `/vendor/...`, `/styles/...`, `/icons/...`, `/sw.js` und `/manifest.webmanifest` liefern 200. Die Quellen (inklusive Docs und Tests) bleiben im Space-Repository und können bei öffentlichem Space auf dem Hugging-Face-Hub sichtbar sein.

Die App wird über die direkte statische URL `https://<subdomain>.static.hf.space/` geöffnet. Da die Seite auch in einem Hugging-Face-Space-iframe eingebettet sein kann, zeigt das Login-Gate dort keinen In-Frame-OAuth-Start, sondern einen Hinweis mit einem Link „In neuem Tab öffnen“ (`target="_blank"`, `rel="noopener"`) auf die direkte App-URL. Die Anmeldung funktioniert im direkten Tab per Same-Tab-Redirect zurück auf die App-Basis-URL.

Ablauf der Anmeldung:

1. Klick auf „Mit Hugging Face anmelden“ erzeugt `state` und PKCE-Verifier/Challenge (S256), speichert die ausstehende Autorisierung 10 Minuten in `sessionStorage` und navigiert zur festen Authorize-URL `https://huggingface.co/oauth/authorize`.
2. Der Callback (`?code=&state=` oder `?error=`) wird an der App-Basis-URL validiert; der Code wird per Form-POST an `https://huggingface.co/oauth/token` (ohne Client-Secret, mit `code_verifier` und `client_id`) getauscht.
3. Die Identität kommt aus `https://huggingface.co/oauth/userinfo`; aus dem stabilen `sub` wird per SHA-256 ein 64-stelliger Hex-Schlüssel gebildet. Die Sitzung wird nur in `sessionStorage` gespeichert; die Callback-Query wird per `history.replaceState` aus der URL entfernt.
4. Abmelden ruft bestmöglich `https://huggingface.co/oauth/revoke` auf (Form-POST mit `token`, `client_id`, `token_type_hint=access_token`, `keepalive`) und löscht die Sitzung; die lokale Datenbank des Kontos bleibt erhalten.

Variable Injection: Statische Spaces injizieren `window.huggingface.variables` (öffentliche Werte wie `OAUTH_CLIENT_ID` und `OAUTH_SCOPES`) vor der CSP-Meta. Fehlen `OAUTH_CLIENT_ID` oder der Scope `inference-api`, zeigt das Login-Gate eine deutsche Konfigurationsfehlermeldung und startet keinen OAuth-Flow.

## PGlite-Vendoring, pro-Konto-Datenbank und Schema v2

PGlite wird nicht zur Laufzeit von einem CDN geladen, sondern vollständig unter `vendor/pglite/` mitgeliefert:

- **Version:** `@electric-sql/pglite@0.6.4` (siehe `vendor/pglite/VERSION.txt`)
- **Inhalt:** Browser-ESM-Distribution (`index.js`, `pglite.js`, `initdb.js`, `templating.js`, `chunk-*.js`), `pglite.wasm`, `initdb.wasm`, `pglite.data` sowie `LICENSE`.
- **Laden:** `src/smarter-eat/local-store/boundary/pglite-loader.js` importiert `../../../../vendor/pglite/index.js` relativ; PGlite löst WASM-/Datenpfade relativ zu `import.meta.url` auf.
- **Persistenz pro Konto:** Jedes Hugging-Face-Konto verwendet `idb://smarter-eat-user-<sha256(sub)>` (64 Hex-Zeichen). Gleiche Konten finden ihre Daten nach erneutem Login im selben Browser wieder; andere Konten sehen sie nicht über die App. Beim Logout wird die Datenbank nicht gelöscht.
- **Legacy-Datenbank:** Die alte Datenbank `idb://smarter-eat` (die möglicherweise einen alten API-Token enthielt) wird **nie geöffnet oder migriert**. Nach erfolgreicher Anmeldung versucht die App, die exakten Legacy-IndexedDB-Namen `/pglite/smarter-eat` und `smarter-eat` bestmöglich zu löschen; Fehler sind nicht fatal, und `smarter-eat-user-*`-Datenbanken werden nie gelöscht. Alte lokale Daten werden dadurch bewusst zurückgesetzt.
- **Schema v2:** Migration v1 bleibt unverändert; v2 entfernt `inference_config.base_url` und `inference_config.api_token`, erlaubt `chat_turn.error_kind = 'unauthorized'` und macht `chat_turn.user_message_id` nullable mit `ON DELETE SET NULL`, sodass das Löschen des Chat-Verlaufs Durchläufe und Vorschläge erhält. `inference_config.model` und alle übrigen Daten bleiben erhalten. Migrationen laufen transaktional und idempotent über den `schema_migration`-Runner.

### PGlite aktualisieren

1. Neue Version von `@electric-sql/pglite` installieren (gleiche Version in `package.json` `devDependencies` pinnen).
2. Den kompletten Browser-ESM-Build aus `node_modules/@electric-sql/pglite/dist/` kopieren: `index.js`, `pglite.js`, `initdb.js`, `templating.js`, alle referenzierten `chunk-*.js`, `pglite.wasm`, `initdb.wasm`, `pglite.data` und `LICENSE`. Keine `.map`-Dateien oder nicht referenzierten Zusatzpakete werden benötigt.
3. `vendor/pglite/VERSION.txt` mit der neuen Version aktualisieren.
4. Sicherstellen, dass alle neuen/entfernten Vendoring-Dateien in `PRECACHE_URLS` in `sw.js` eingetragen sind.
5. `npm run check`, `npm run build:space` und den Offline-/Reload-E2E-Test ausführen. Die CSP in `index.html` enthält `'wasm-unsafe-eval'` für WebAssembly.

## Service Worker und Cache-Versionierung

`sw.js` verwendet eine cache-first-Strategie für gleich-originige GET-Anfragen der App-Shell und fällt bei Navigationen auf `index.html` zurück (auch bei Callback-Navigationen mit Query; die App bereinigt die URL anschließend per `history.replaceState`). Nicht-GET-Anfragen (insbesondere KI-`POST`s), cross-origin Anfragen, OAuth-Endpunkte (`https://huggingface.co/oauth/*`) sowie Inferenz-Anfragen an `https://router.huggingface.co` werden **nie** abgefangen oder gecacht. Die Vorschau-Liste (`PRECACHE_URLS`) enthält alle Laufzeitdateien inklusive der Module unter `hf-auth/` und wird beim Install atomar über `cache.addAll` vorab gecacht.

**Wichtig:** Bei jeder Änderung an Laufzeitdateien (`index.html`, `manifest.webmanifest`, `styles/`, `icons/`, `src/`, `vendor/`) muss `CACHE_VERSION` in `sw.js` erhöht werden (aktuell `'v5'`, z. B. von `'v4'` auf `'v5'`). Ebenso müssen neue Laufzeitdateien in `PRECACHE_URLS` aufgenommen werden. Durch die cache-first-Strategie und die Bereinigung alter Cache-Namen beim Aktivieren erhalten Clients sonst weiterhin die alte Version. Neue Service-Worker-Versionen rufen `skipWaiting()` und `clients.claim()` auf; ein Hinweis auf eine neue Version wird in der App nicht-intrusiv angezeigt.

Hinweis: Beim allerersten Besuch kann der Service Worker noch nicht offline dienen; erst nach erfolgreichem Laden und Aktivierung sind App-Shell und lokale Daten offline verfügbar. Eine gültige Sitzung im selben Tab wird beim Offline-Reload aus `sessionStorage` wiederhergestellt; ein neuer Tab oder eine abgelaufene Sitzung zeigt offline das Login-Gate (Anmeldung erfordert Netzwerk).

## Datenschutz und Sicherheit

- **Lokal-only pro Konto:** Profil, Tage, Einträge, Chat-Verlauf, Vorschläge und die Modell-Konfiguration werden ausschließlich lokal in der PGlite-Datenbank des jeweiligen HF-Kontos (IndexedDB) gespeichert. Es gibt kein Server-Backend, keine Cookies, keine Analytics-, CDN-, Font- oder Avatar-Aufrufe. Statische Space-Dateien sind öffentlich herunterladbar; das Login-Gate ist eine clientseitige Zugriffsschranke.
- **Externe Kommunikation:** ausschließlich OAuth/OIDC auf `https://huggingface.co/oauth/{authorize,token,userinfo,revoke}` (Authorize per Top-Level-Navigation) und explizite Inferenz-POSTs an `https://router.huggingface.co/v1/chat/completions`. OAuth nutzt PKCE S256, zufälligen `state`, 10-Minuten-Ablauf für ausstehende Autorisierungen, Redirect-URI-Prüfung, kein Client-Secret und `credentials: 'omit'` für Token/Userinfo/Revoke.
- **Sitzungs-Token:** existiert nur während der aktiven Sitzung im `sessionStorage`-Schlüssel `smarter-eat:auth:session` und im `Authorization: Bearer`-Header der Inferenzanfrage. Der Token wird nicht in `localStorage`, Cookies, URL, DOM, PGlite, Service-Worker-Cache, Konsole oder Fehlermeldungen geschrieben. Die CSP in `index.html` erlaubt nur `'self'`, `https://huggingface.co` und `https://router.huggingface.co`.
- **Kein konfigurierbarer Token/URL mehr:** Die Einstellungen speichern nur das Modell; Basis-URL und Sitzungs-Token werden nicht in der Datenbank abgelegt. Rohe OAuth-Antworten oder Provider-Fehlerinhalte werden nie angezeigt oder geloggt.
- **XSS-Schutz:** Alle Nutzer- und Provider-Texte werden über `textContent`/DOM-Knoten gerendert; `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` und `new Function` sind per ESLint-Regeln untersagt. `index.html` enthält eine strikte CSP-Meta ohne Inline-Skripte/-Styles.
- **SQL-Injektion:** Alle Laufzeitabfragen verwenden `$1..$n`-Platzhalter mit Parameter-Arrays über `local-store`; Schema-DDL und Migrationen bestehen aus statischen Konstanten.
- **Lokale Sicherheits- und Qualitätskontrollen:** ESLint (Flat Config inkl. Verbote für `innerHTML`/`eval`/`new Function`), jscpd-Duplikationsschwelle in `src/`, CSP in `index.html`, parametrisierte SQL-Abfragen, `npm audit --omit=dev --audit-level=high`, die eingecheckte `package-lock.json` sowie die lokalen Git-Hooks bleiben aktiv. Remote-CodeQL-SAST und Dependabot wurden bewusst entfernt und durch keinen anderen Remote-Dienst ersetzt; `npm audit`, `npm outdated` und Lockfile-Pflege sind manuelle Maintainer-Aufgaben.
- **Cache leeren / Chat-Verlauf löschen:** In den Einstellungen leert „Cache leeren und neu laden“ die App-Shell-Caches (Präfix `smarter-eat-shell-`) und lädt die App neu, ohne PGlite-/IndexedDB-Daten zu verändern. In der Heute-Ansicht löscht „Chat-Verlauf löschen“ nur die angezeigten Chat-Nachrichten (`chat_message`); Durchläufe, Vorschläge, Tages-Einträge, Profil und KI-Konfiguration bleiben erhalten.
- **Sicherung und Wiederherstellung:** In den Einstellungen im Bereich „Daten“ kannst du alle lokal gespeicherten Daten als UTF-8-JSON-Sicherung exportieren und eine Sicherung wieder importieren. Die Sicherung enthält Profil, Tage, Essens- und Bewegungseinträge, Chat-Nachrichten, Chat-Durchläufe, Vorschläge, Vorschlagseinträge sowie das gespeicherte KI-Modell; API-Token, Basis-URL, Sitzungs-Token und interne `schema_migration`-Einträge werden nie exportiert. Ein Import ersetzt nach ausdrücklicher Bestätigung alle vorhandenen Nutzerdaten atomar in einer PGlite-Transaktion und lädt die App neu. Der Sitzungs-Token des angemeldeten Hugging-Face-Kontos ist nicht Teil der Sicherung und bleibt von Export und Import unberührt; auf einem anderen Gerät musst du dich nach dem Import erneut bei Hugging Face anmelden. Die Sicherungsdateien sind unverschlüsseltes JSON mit privaten Daten und sollten sicher aufbewahrt werden. Zum Zurücksetzen auf einen leeren Stand kann eine Sicherung ohne Profil importiert oder alternativ alle Browser-Website-Daten gelöscht werden; das Löschen der Website-Daten entfernt auch alle pro-Konto-Datenbanken.

## Architekturüberblick (BCE)

Die Geschäftslogik ist nach Boundary-Control-Entity (BCE) in Business Components unter `src/smarter-eat/` gegliedert:

| Business Component | Verantwortung |
| --- | --- |
| `hf-auth` | Hugging-Face-OAuth (Authorization Code + PKCE), Session-Lebenszyklus, `sessionStorage`-Adapter, Login-Gate und Konto-/Logout-UI |
| `profile` | Profil, Validierung, Mifflin-St-Jeor-Grundumsatz, Zielanpassung, Profil-Snapshot |
| `inference-settings` | Lokale Modell-Konfiguration, feste HF-Router-URL, Konfiguriert-Status |
| `daily-log` | Tage, Einträge, Summen, Budget, Ampel, Tages-/Verlaufs-/Tagesansicht |
| `chat-nutrition` | Heutiger KI-Chat, Prompt/Parser, Inferenz-Client mit Sitzungs-Token, Vorschlagsprüfung, Retry-/Fallback-Lebenszyklus inkl. 401 |
| `data-backup` | Versioniertes Sicherungsformat, Export-/Import-Validierung, atomarer Datenaustausch mit Modell-Übernahme und Sequenz-Reset (ohne Schemaänderung) |
| `local-store` | PGlite-Loader, Datenbankadapter, versionierte Migrationen (Schema v2), best-effort Legacy-IndexedDB-Bereinigung |
| `app-shell` | Auth-gesteuerter Bootstrap, Callback-/Session-Wiring, pro-Konto-Datenbankkomposition, App-Cache- und Daten-Bereich, In-Page-Navigation, PWA-/Online-Registrierung |

Dateien liegen jeweils unter `src/smarter-eat/<bc>/{boundary,control,entity}/`. Regeln: Boundaries rufen nur eigene Controls auf; Controls nutzen die `local-store`-Boundary nur über injizierte DB-Objekte; Entities enthalten keine Protokoll-/UI-Belange und importieren keine Boundaries; `chat-nutrition` importiert nicht `hf-auth` (Token-Provider und Expiry-Callback werden injiziert); kein BC hängt von `app-shell` ab. Benutzereingaben werden vor SQL immer über Parameter gebunden. Das Schema v2 umfasst `profile`, `inference_config` (nur `model`), `day`, `food_entry`, `movement_entry`, `chat_message`, `chat_turn`, `food_proposal`, `proposal_item` und `schema_migration`. Migration v2 kombiniert beide Änderungen: `inference_config.base_url` und `inference_config.api_token` werden entfernt, `chat_turn.error_kind` erlaubt `unauthorized` und `chat_turn.user_message_id` wird nullable mit `ON DELETE SET NULL`, sodass das Löschen des Chat-Verlaufs Durchläufe und Vorschläge erhält.

## Rollback / Betrieb

Die App wird als statische Dateisammlung im Hugging Face Space (`dist/`) ausgeliefert. Ein Rollback erfolgt als Revert-Commit auf einen bekannt guten Stand im Space-Repository und Push in das Space-Repository; der HF-Build-Job führt erneut `npm ci --include=dev && npm run check:space` aus und veröffentlicht eine neue verifizierte `dist/`-Ausgabe. Schlägt das Gate fehl, bleibt die zuvor veröffentlichte Ausgabe bestehen. Vor einem Rollback kann der Build lokal mit `npm ci --include=dev && npm run check:space` und einer Vorschau von `dist/` (siehe oben) reproduziert werden. Schema-Migrationen sind versioniert (v2); künftige Änderungen sollten additiv als neue Migrationsversion erfolgen. Ein Downgrade auf Schema v1 bzw. auf die alte `idb://smarter-eat`-Datenbank wird nicht unterstützt: Pro-Konto-Datenbanken werden nicht zurückmigriert, und die alte Datenbank wurde bestmöglich gelöscht bzw. wird nie geöffnet. Bei einem Rollback sollten Nutzer mit leerem Zustand rechnen; es existieren keine Serverdaten.

Bekannte Einschränkungen: Es gilt weiterhin eine einzelne PGlite-Verbindung / ein aktiver Tab pro Konto (gleichzeitige Schreibzugriffe mehrerer Tabs werden nicht unterstützt). Eine Anmeldung ist pro Tab erforderlich (`sessionStorage`); in einem iframe eingebettete Space-Ansichten leiten zum Öffnen in einem neuen Tab an. Es gibt keinen Refresh-Token-Flow; nach Ablauf (Space-Konfiguration 480 Minuten) ist eine erneute Anmeldung nötig.
