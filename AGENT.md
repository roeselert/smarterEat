# Agent Architecture & Documentation Template 

## Stakeholder und Stakeholder Requirements

| Rolle | Nutzung | Erwartungshaltung |
|---|---|---|
| `User` | `Protokolliert sein Essen` | `Daten bleiben privat` |


# System Kontext
| System | Nutzung | Bemerkung |
|---|---|---|
| `Huggingface` | `Inference Provider & OAuth Anmeldung` | `Fester Router https://router.huggingface.co/v1, OAuth PKCE Scope inference-api; Basis-URL und API-Token sind nicht konfigurierbar (nur Modell lokal)` |


# Qualitätsszenarien / Änderungsszenarien

| Characteristics (ISO 25010) | Quelle / Ereignis (Stimulus) | Umgebung / Bedingungen | Reaktion des Systems | Messgröße |
|---|---|---|---|---|
| `<Rolle-1>` | `<Kontakt-1>` | `<Erwartung-1>` | | |
| `<Rolle-2>` | `<Kontakt-2>` | `<Erwartung-2>` | | |

# Querschnittliche Konzepte
| Name | Einsatzzweck | Erläuterung |
|---|---|---|
| Use Boundary-Control-Entity (BCE)| Use the pattern to structure the code | https://bce.design/ |
| CI/CD pipeline | build and develop the app | `Hugging Face Static Space` Build-Job führt bei Push `npm ci --include=dev && npm run check:space` als maßgebliches Remote-Gate aus (lint, duplication, test:unit, build:space, verify:space); ein fehlgeschlagenes Gate bricht den Build ab und veröffentlicht kein neues `dist/`. Lokal: `.githooks/pre-commit` (lint + duplication) und `.githooks/pre-push` (`npm run check`: check:space + Playwright e2e + `npm audit --omit=dev --audit-level=high`); Hooks sind optional und bypassbar |
| Always use prepared statemsntds | Accessing database | always use prepared statements to prevent sql-injection |

# Deployment 
| Technologie | Einsatzzweck | Erläuterung |
|---|---|---|
| `Hugging Face Static Space` | `Hosting` | `Statische PWA; HF Build-Job mit app_build_command npm ci --include=dev && npm run check:space; npm run build:space kopiert nur RUNTIME_ENTRIES nach dist/, npm run verify:space prüft Inventar und Frontmatter; app_file dist/index.html, daher wird nur dist/ ausgeliefert (Nicht-Laufzeitpfade liefern 404); Quellen bleiben im Space-Repo und können auf dem Hub sichtbar sein; direkte URL https://<subdomain>.static.hf.space/` |
| `Hugging Face OAuth` | `Anmeldung` | `Authorization Code + PKCE (S256), Scope inference-api, Token nur in sessionStorage, Login-Gate vor App/DB` |
| `pglite` | `RDBMS` | `Lokale IndexedDB pro HF-Konto unter idb://smarter-eat-user-<sha256(sub)>; Legacy-DB idb://smarter-eat wird nicht geöffnet und bestmöglich gelöscht` |
| `Browser` | `Runs PWA locally` | `Service Worker Cache v5; offline nur mit gültiger Sitzung im selben Tab` |
| `Lokale Git-Hooks` | `Lokale Qualitäts-Gates (optional)` | `.githooks/pre-commit` führt `npm run lint` und `npm run duplication` aus; `.githooks/pre-push` führt `npm run check` aus (`check:space`, Playwright-E2E, Production-Audit); Aktivierung per `git config core.hooksPath .githooks`; Hooks sind lokal/bypassbar, das HF-Build-Gate bleibt maßgeblich; lokale E2E benötigt Playwright Chromium, `npm run check` ist auch manuell ausführbar |
 
---

## 4. Basic Tooling & Operations

### Code Quality & Security Controls
* **Code Style & Linting:** ESLint Flat Config (`eslint.config.js`) inklusive Verbote für unsafe DOM APIs, `eval` und `new Function`; `.githooks/pre-commit` führt `npm run lint` und `npm run duplication` aus.
* **Duplicate Code:** jscpd (`npm run duplication`, `.jscpd.json`) mit Schwelle ≤ 5 % in `src/`.
* **Security & Bugs:** Lokale Kontrollen: ESLint-Regeln, parametrisierte SQL-Abfragen, CSP-Meta in `index.html`, `npm audit --omit=dev --audit-level=high` und eingecheckte `package-lock.json`. Remote-CodeQL-SAST wurde entfernt und durch keinen anderen Remote-Dienst ersetzt.
* **Dependency Management:** Kein Remote-Dependency-Bot; Dependabot wurde entfernt und nicht ersetzt. Abhängigkeitsprüfung und Lockfile-Pflege erfolgen manuell (`npm audit`, `npm outdated`); `package-lock.json` bleibt eingecheckt.
* **Build & Release Gates:** Der Hugging Face Space Build-Job (`README.md`-Frontmatter `app_build_command: npm ci --include=dev && npm run check:space`) führt das schnelle Gate (`lint`, `duplication`, `test:unit`, `build:space`, `verify:space`) aus; ein Fehler bricht den Build ab und veröffentlicht kein neues `dist/`. Der lokale Pre-Push-Hook (`npm run check`) ergänzt Playwright-E2E und Production-Audit. Runtime-only-Serving: nur `dist/` wird ausgeliefert; `scripts/verify-space.js` prüft das exakte Laufzeit-Inventar und die Space-Frontmatter.

---
