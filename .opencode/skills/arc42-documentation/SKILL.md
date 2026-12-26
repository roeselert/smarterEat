---
name: arc42-documentation
description: 'Generate, update, and review source-derived arc42 architecture documentation, and detect drift between code and documentation. Use for as-built architecture docs, context/building-block/runtime/deployment views, crosscutting concepts, architecture decisions, quality requirements, risks, glossary, or docs-vs-code drift audits. Triggers on "arc42", "architecture documentation", "architecture doc", "document architecture from code", "architecture drift", and "docs vs code". Not for standalone overview diagrams only.'
argument-hint: "[generate | update | review] [system, module, or documentation path]"
---

# arc42 Architecture Documentation

Produce and review evidence-based, as-built arc42 documentation derived from the repository. The code, build manifests, configuration, and infrastructure in the current working tree are the source of truth. Existing documentation is a set of claims to verify, not evidence.

## Core rules

1. **Document what exists, not what might exist.** Describe the current implementation. Do not invent requirements, actors, rationale, traffic volumes, service levels, team structures, production topology, or future plans.
2. **Cite evidence for every material claim.** Use repo-relative paths plus a symbol or line where useful, for example `src/main/java/.../OrderController.java#create` or `pom.xml`. For diagrams, state the evidence in a caption or the surrounding text. Prefer stable symbols over line numbers.
3. **State uncertainty explicitly.** When required arc42 content is not recorded or inferable from the repository, write `Not evidenced in the repository.` Do not fill the gap with plausible-sounding architecture.
4. **Do not copy secrets or sensitive values.** Reference configuration keys and files only. Never reproduce passwords, tokens, private keys, connection strings containing credentials, or real customer data.
5. **Keep it architectural and concise.** Explain boundaries, responsibilities, interactions, and significant decisions. Do not restate framework documentation, list every class, or include full source code.
6. **Use actual names and versions.** Component, module, package, class, endpoint, topic, table, and configuration names must exist in the repository. Versions must come from manifests or lockfiles, not memory.
7. **Never cite tests as the only evidence of production structure or behavior.** Tests may corroborate behavior, quality controls, and verification status. Production modules, configuration, and infrastructure must be evidenced by production code/config.
8. **Treat diagrams as claims.** Every node, edge, protocol, and direction in a diagram must be supported by code or configuration.

## Canonical output

Write the complete arc42 document to:

```text
docs/arc42/arc42.md
```

Use one artifact by default so section references, IDs, and reviewer findings have a stable target. Only use another path when the caller explicitly requests one.

When updating an existing document, preserve accurate verified content and stable IDs, re-verify every changed section, and remove claims that no longer match the code. Never preserve stale content just to minimize the diff.

## Authoring workflow

### 1. Establish scope and collect evidence

Read repository instructions (`AGENTS.md`, `AGENT.md`, `_AGENT.md` when present, `README.md`) and any project-specific architecture templates or documentation guidelines, then inspect the system from these sources:

- **Identity and goals:** README, application names, entrypoints, runnable modules, existing requirement/spec files, and production features.
- **Build and runtime:** `pom.xml`, `build.gradle*`, `package.json`, lockfiles, language/runtime versions, framework starters, and plugins.
- **Structure:** package/module directories, dependency wiring, cross-module imports, boundaries, controls, entities, and shared concerns.
- **Interfaces:** controllers, routes, messaging listeners, schedulers, clients, API specifications, DTOs, validation, authentication/authorization rules, and error handling.
- **Data:** entities, repositories, schema/migration files, database configuration, caches, and file/object storage.
- **Runtime behavior:** trace representative entrypoints through orchestration, domain logic, persistence, and outbound calls. Note transactions, async paths, retries, and failure paths where evidenced.
- **Deployment and operations:** Dockerfiles, Compose, Kubernetes/Helm, CI pipelines, profiles, ports, environment variables, health/metrics endpoints, logging configuration, and external infrastructure.
- **Quality and debt:** test layout and quality gates, observability/security configuration, dependency risks, TODOs/FIXMEs, disabled checks, and other concrete signals.

Treat any pre-existing architecture documentation, ADRs, and comments as claims to check against implementation. A comment or README statement contradicted by executable code/configuration is drift, not proof.

For a multi-application repository, document the module or application named by the caller. If the caller did not identify one and scope cannot be determined from the request or repository, stop and return the specific scope decision needed instead of documenting the wrong system.

### 2. Build an evidence map before writing

Map collected evidence to the 12 arc42 sections below. Identify:

- building blocks and their exact paths and interfaces;
- at least one end-to-end runtime scenario when an executable flow exists (typically 3-5 for a service, prioritizing primary flows, security, persistence, async/messaging, and error paths);
- deployment units and infrastructure actually present;
- crosscutting mechanisms with implementation evidence;
- architecturally significant decisions and whether their rationale is recorded;
- measurable quality scenarios and whether evidence exists;
- concrete risks or debt with evidence;
- domain terms used consistently by the code.

Do not start writing while a material mapping is unresolved; inspect more code first.

### 3. Write the document

Use this top-level structure. All 12 sections are required. If a section is not applicable, keep the heading and state why. Subsections may be adapted, but preserve the section order and numbering.

```markdown
# <System Name> — arc42 Architecture Documentation

> Scope: <repository/module/application covered>
> Baseline: <current working tree, or supplied branch/commit>
> Evidence convention: <path and symbol references; "Not evidenced in the repository." marks gaps>

## 1. Introduction and Goals
### 1.1 Requirements Overview
### 1.2 Quality Goals
### 1.3 Stakeholders

## 2. Constraints

## 3. Context and Scope
### 3.1 Business Context
### 3.2 Technical Context

## 4. Solution Strategy

## 5. Building Block View
### 5.1 Whitebox Overall System
### 5.2 <Building Block or Level 2 View>
### 5.3 <Further Levels Only When Useful>

## 6. Runtime View
### 6.1 <Scenario>

## 7. Deployment View

## 8. Crosscutting Concepts

## 9. Architecture Decisions

## 10. Quality Requirements
### 10.1 Quality Tree
### 10.2 Quality Scenarios

## 11. Risks and Technical Debt

## 12. Glossary
```

Use stable IDs for traceable items: `C-1` for constraints, `BB-1` for building blocks, `SCN-1` for runtime scenarios, `QS-1` for quality scenarios, `ADR-1` for decisions, `RISK-1` for risks, and `GL-1` for glossary terms.

### Section guidance

| Section | Derive from | Required content and guardrails |
| --- | --- | --- |
| 1. Introduction and Goals | README, entrypoints, production features, existing requirements/specs | Short system purpose, actual capabilities/requirements overview, 3-5 prioritized quality goals with evidence, and evidenced stakeholder roles (users, clients, operators, developers). Do not invent business goals or named people. |
| 2. Constraints | Manifests, runtime/framework versions, build plugins, infrastructure, repo conventions, licenses | Table of technical, organizational, and convention constraints with ID, constraint, type, evidence, and architectural implication. Distinguish explicit repository rules from observed de facto conventions. |
| 3. Context and Scope | Entrypoints, clients, outbound adapters, messaging, database/files, configuration | Business context (actors, external systems, purpose) and technical context (channels, protocols, data exchanged). Include an in-scope/out-of-scope statement and a context diagram. Show the system as one box; do not put internal building blocks in the context diagram. |
| 4. Solution Strategy | Structure, dependency choices, integration patterns, deployment, crosscutting mechanisms | Concise explanation of architecture style/decomposition, technology choices, how quality goals are addressed, and key integration/data/runtime tactics. Every strategy must be consistent with sections 5-8. |
| 5. Building Block View | Production packages/modules/classes, interfaces, dependency wiring | Whitebox level 1 with building blocks, responsibilities, interfaces, and code paths. Add level 2 (and deeper only when valuable) for non-trivial blocks. Use black-box/white-box views and a building-block table (`BB-*`) plus diagram. Show actual boundary/control/entity layering when the code uses BCE; do not impose layers that are absent. |
| 6. Runtime View | Entrypoints traced through implementation, security, persistence, messaging, external calls, error handling | Scenario table (`SCN-*`) and sequence/activity diagrams for important end-to-end flows. Show participating building blocks, call direction, protocol, persistence/external systems, transaction/async boundaries, and significant error paths where evidenced. Do not invent happy-path branches or fallback behavior. |
| 7. Deployment View | Docker/Compose/K8s/Helm, CI/CD, profiles, ports, env/config, volumes, health/metrics | Deployment diagram and mapping from infrastructure nodes to executable artifacts. Include ports/protocols, configuration sources, persistence/broker dependencies, probes/scaling, and operational endpoints when present. If the repository contains no deployment definition, say so rather than inventing production topology. |
| 8. Crosscutting Concepts | Security config, validation, transactions, persistence, error handling, logging/metrics, config, API/messaging conventions, caching, concurrency, testing | Table or subsections for each evidenced concept: rule/approach, implementation evidence, affected building blocks. Describe the repository's actual implementation, not generic framework behavior. Include only concepts relevant to the system. |
| 9. Architecture Decisions | Existing ADRs plus significant choices visible in dependencies, code structure, config, and infrastructure | Table (`ADR-*`) with decision, status, evidence, and consequences. Cover only architecturally significant decisions. If rationale is not recorded in the repository, state that; never invent it. Distinguish accepted recorded ADRs from decisions reconstructed from code. |
| 10. Quality Requirements | Quality goals, tests, quality gates, security/observability config, operational settings, explicit requirements | Quality tree and concrete quality scenarios (`QS-*`): quality characteristic, stimulus, response, measurable expectation, evidence or gap. Distinguish verified/configured behavior from desired but unverified quality goals. Do not claim benchmark, availability, or throughput figures without evidence. |
| 11. Risks and Technical Debt | TODO/FIXME/HACK markers, risky defaults, missing controls/tests, dependency/version signals, coupling, obsolete paths, operational gaps | Concrete risk/debt items (`RISK-*`) with evidence, impact, and suggested direction. Separate observed defects/debt from speculative concerns. Do not list generic best-practice boilerplate without repository evidence. |
| 12. Glossary | Domain classes/enums/entities, route and table names, domain terms in code/config | Table (`GL-*`) of domain terms actually used, definition as used by the system, and code mapping. Keep terminology consistent with the rest of the document. |

### Diagrams and traceability

- Use Mermaid (`flowchart`, `sequenceDiagram`, `C4Context` only if supported/rendered by the target, otherwise `flowchart`) or simple text diagrams that render in the target Markdown environment.
- Keep node labels readable and use the actual system/component names. Avoid special characters that break Mermaid syntax.
- A diagram must agree with the corresponding table and prose. Do not introduce a component, external system, protocol, or call direction that appears nowhere else.
- Cite the code/config path(s) below each diagram. For runtime diagrams, cite the traced entrypoint and key collaborators.
- Prefer tables with evidence columns for repeated facts; use prose for rationale and boundaries.

### Updating existing documentation

1. Read the existing document fully and identify stable IDs, verified sections, and claims that lack evidence.
2. Re-inspect changed and potentially affected code, configuration, dependencies, and infrastructure. Use the current working tree as baseline.
3. Re-verify every claim touched by the change and remove or correct stale content, including diagrams, versions, routes, config keys, paths, and IDs.
4. Preserve accurate unaffected content and IDs; add new IDs rather than reusing removed ones.

## Drift review workflow

Use this workflow for an architecture-documentation review. The reviewer is read-only: report findings with evidence; never edit the document, code, or configuration.

### 1. Read and inventory the document

Read the entire document, including diagrams and tables. Check that all 12 arc42 sections exist and are meaningfully populated or explicitly marked not applicable/not evidenced.

Break the document into checkable claims:

- system scope, purpose, capabilities, and quality goals;
- technologies, versions, build/runtime constraints;
- building blocks, responsibilities, packages/paths, and interfaces;
- routes, messaging, persistence, data ownership, and external integrations;
- runtime sequences, call directions, transactions, async boundaries, and error paths;
- deployment nodes, artifacts, ports, configuration, and operational endpoints;
- crosscutting rules and their implementation;
- decisions, quality scenarios, risks, and glossary-to-code mappings;
- every diagram node, edge, label, and direction.

### 2. Verify independently against the current code

Start from manifests, configuration, entrypoints, package structure, and infrastructure, then compare each claim to the implementation. Do not assume the document is correct and only spot-check it. Use read-only commands (for example `git status`, `git log -1`, `git diff`, `find`, or file-content searches) to establish the code baseline; never mutate git state or files.

Classify each claim:

- **VERIFIED** — supported by current code/configuration.
- **DRIFT** — contradicted by current code/configuration (renamed, moved, removed, changed behavior, protocol, version, deployment, or relationship).
- **MISSING_IN_DOC** — an architecturally significant current fact, building block, interface, flow, deployment element, or control is absent from the document.
- **UNVERIFIABLE** — presented as fact but not checkable from the repository (for example runtime traffic, organization, production topology, or unrecorded rationale). Claims explicitly labeled as supplied context or `Not evidenced in the repository.` are not findings by themselves.

Do not flag every class, getter, or trivial detail as missing. Focus on architecture: boundaries, responsibilities, dependencies, interfaces, data, runtime behavior, deployment, quality mechanisms, and risks.

### 3. Check consistency and coverage

- Verify all 12 sections exist; mark each `Complete`, `Partial`, `Missing`, or `Not applicable`.
- Check document-internal consistency: prose vs tables vs diagrams, and section cross-references/IDs.
- Check that runtime scenarios use building blocks defined in the building block view and deployment elements defined in the deployment view.
- Check that the building block view reflects the actual module/package/boundary structure and does not claim non-existent layering or dependencies.
- Check that no secrets are exposed.
- Check that unverifiable statements are labeled rather than asserted.

### 4. Report findings

Order findings by severity and give every finding actionable evidence:

- **Blocker** — documentation could cause a dangerous security or operational action, or fundamentally misstates the system boundary/integrity in a way that makes the document unsafe to rely on.
- **Major** — wrong or missing system boundary, building block, interface, data ownership, runtime flow, deployment element, security/quality mechanism, or a required arc42 section/view that is absent or materially misleading.
- **Minor** — stale non-structural detail: renamed/moved class or path, changed config key, outdated version not affecting architecture understanding, minor omitted component, or small diagram inconsistency.
- **Nit** — wording, formatting, or minor clarity issue without factual drift.

Each finding must include: severity, drift type, document location, code evidence, expected vs actual, impact, and suggested correction for `arc42-documenter`. A missing or unverifiable material claim is a finding, not a pass.

### Review status

- `DRIFT_DETECTED` — one or more Blocker, Major, or Minor drift/missing-documentation findings exist.
- `INCOMPLETE` — no drift finding exists, but required sections, coverage, or verifiable evidence are missing (including unverifiable claims presented as fact). If drift and coverage gaps both exist, report `DRIFT_DETECTED` and list the coverage gaps.
- `IN_SYNC` — all 12 sections are complete/not-applicable, material claims are verified, and no Blocker, Major, or Minor findings remain.

## Final self-check

Before returning generated/updated documentation or a review report:

- [ ] Every material claim has repository evidence or is explicitly marked as not evidenced.
- [ ] No invented rationale, actors, quality figures, production topology, or requirements.
- [ ] All 12 required sections are present in order (or the gap is reported during review).
- [ ] Names, paths, versions, routes, config keys, and symbols match the current working tree.
- [ ] Diagrams match the prose, tables, and code; evidence is cited for diagrams.
- [ ] No secrets or sensitive values are copied.
- [ ] Stable IDs are consistent and traceable.
- [ ] The reviewer made no file changes and treated the code as the as-is baseline.
