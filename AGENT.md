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
| CI/CD pipeline | build and develop the app | in addition run code quality checks and automated tests |
| Always use prepared statemsntds | Accessing database | always use prepared statements to prevent sql-injection |

# Deployment 
| Technologie | Einsatzzweck | Erläuterung |
|---|---|---|
| `Hugging Face Static Space` | `Hosting` | `Statische PWA; npm run build:space kopiert nur Laufzeitdateien nach dist/ (app_file dist/index.html); direkte URL https://<subdomain>.static.hf.space/` |
| `Hugging Face OAuth` | `Anmeldung` | `Authorization Code + PKCE (S256), Scope inference-api, Token nur in sessionStorage, Login-Gate vor App/DB` |
| `pglite` | `RDBMS` | `Lokale IndexedDB pro HF-Konto unter idb://smarter-eat-user-<sha256(sub)>; Legacy-DB idb://smarter-eat wird nicht geöffnet und bestmöglich gelöscht` |
| `Browser` | `Runs PWA locally` | `Service Worker Cache v2; offline nur mit gültiger Sitzung im selben Tab` |
 
---

## 4. Basic Tooling & Operations

### Code Quality & Security Controls
* **Code Style & Linting:** Managed via `[e.g., ESLint / Black / Flake8]`. Pre-commit hooks enforce compliance before code is pushed.
* **Duplicate Code:** Monitored using `[e.g., SonarQube / Jscpd]` with a maximum strict threshold set to `[X]%`.
* **Security & Bugs:** Automated SAST (Static Application Security Testing) scanning is performed by `[e.g., Snyk / GitHub Advanced Security]` on every Pull Request.
* **Dependency Management:** `[e.g., Renovate Bot / Dependabot]` automatically scans and alerts on deprecated, vulnerable, or outdated library versions.

---
