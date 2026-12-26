# Multi-Agent Delivery Workflow

Project-local OpenCode setup for a five-role delivery pipeline:

| Agent | Mode | Responsibility | Edit scope |
| --- | --- | --- | --- |
| `coordinator` | primary | Orchestrates the workflow, asks the user clarification questions, enforces gates, writes `verification.md` | `docs/handoffs/*/verification.md` only |
| `analyst-designer` | subagent | Gathers requirements, clarifies open questions, designs with BCE, writes `design.md` | `docs/handoffs/*/design.md` only |
| `implementer` | subagent | Implements the design in production code | Production files only (tests and handoffs denied) |
| `tester` | subagent | Writes/updates tests and runs verification | Test files only |
| `reviewer` | subagent | Read-only verification of functional requirements, non-functional requirements, BCE, tests, and quality gates | None |

## Usage

Start a new session (the `coordinator` is the project default) and describe the feature, or run:

```text
/deliver <feature request>
```

The coordinator runs the pipeline:

1. **Design** — `analyst-designer` asks clarifying questions through the coordinator, then writes `docs/handoffs/<slug>/design.md`.
2. **Implement** — `implementer` reads the Markdown handoff and changes production code only.
3. **Test** — `tester` reads the same handoff, writes test code only, and runs the relevant suite.
4. **Review** — `reviewer` independently verifies functional and non-functional requirements read-only.
5. **Report** — coordinator resolves any failure loops by routing work back to the owning agent and writes `docs/handoffs/<slug>/verification.md`.

## Artifacts

```text
docs/handoffs/<slug>/
├── design.md         # analyst-designer: requirements, clarifications, BCE design, test plan
└── verification.md   # coordinator: final evidence, requirement status, residual risks
```

## Architecture Documentation (arc42)

The project also includes an as-built arc42 documentation workflow:

| Agent | Mode | Responsibility | Edit scope |
| --- | --- | --- | --- |
| `arc42-documenter` | subagent | Generates or updates evidence-based arc42 documentation from the current source code | `docs/arc42/*` only |
| `arc42-reviewer` | subagent | Read-only audit detecting drift, gaps, and unverifiable claims between the documentation and current code | None |

Both agents follow `.opencode/skills/arc42-documentation/SKILL.md`. The canonical output is `docs/arc42/arc42.md` with all 12 arc42 sections, cited repository evidence, and explicit `Not evidenced in the repository.` markers for gaps rather than invented architecture.

```text
@arc42-documenter Generate arc42 architecture documentation for this repository.
@arc42-reviewer Review docs/arc42/arc42.md against the current source code.
```

The reviewer treats current code as the as-is baseline and reports `IN_SYNC`, `DRIFT_DETECTED`, or `INCOMPLETE` with severity-ranked, actionable findings for the documenter.

## Notes

- Clarification questions are asked by the coordinator via OpenCode's `question` tool; subagents report blockers instead of asking the user directly.
- Edit-tool permissions enforce the code/test/handoff ownership boundaries. Agents are also explicitly instructed not to bypass those boundaries through shell redirection or destructive commands.
- No model is pinned in the agent files, so each subagent inherits the active session model unless you add `model` to its frontmatter.
