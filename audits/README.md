# Audits

This folder holds point-in-time audits of OpenMente. Each audit is a separate Markdown file.

## Naming convention

```
YYYY-MM-DD-<type>-<model-slug>.md
```

- `YYYY-MM-DD` — the date the audit was completed.
- `<type>` — a short kebab-case audit type, for example:
  - `prompt-token-audit`
  - `lesson-quality-audit`
  - `security-audit`
  - `ux-audit`
- `<model-slug>` — the model that performed the audit: the last segment of its model ID (the model name, without provider or vendor namespace), lowercased, with `/`, `:`, `.` and spaces replaced by `-`, and repeated hyphens collapsed. Do not include the provider.

Examples:

- `2026-12-27-prompt-token-audit-deepseek-v4-1-flash-1214-tee.md`
- `2026-12-27-lesson-quality-audit-claude-opus-5-6.md`

## Required metadata in each audit

Every audit file starts with the same fields, using the same date, type and model as its filename:

```markdown
- **Audit date:** YYYY-MM-DD
- **Audit type:** <type>
- **Auditor model:** <provider>/<model-id> (<display name>)
- **Repository commit:** <short commit hash or branch>
```

The rest of the audit is free-form Markdown. State the scope and data sources, separate observations from recommendations, and say what was not inspected.
