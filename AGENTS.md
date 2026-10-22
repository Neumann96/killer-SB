# Project context and handoff

This repository contains a standalone funnel and messaging automation product developed by a solo founder.

Before product work, read `PROJECT_CONTEXT.md` in the repository root. It is the canonical portable context. Check the actual repository before assuming that planned code, commands, deployments, or tests exist.

After a meaningful product decision, implementation milestone, test result, or blocker changes:

- Update `PROJECT_CONTEXT.md` in the same work session.
- Keep confirmed user decisions distinct from agent proposals and assumptions.
- Record only completed work as done, with useful evidence and limitations.
- Update the immediate next action and decision/change logs.
- Preserve existing answers; do not ask the user to repeat recorded information.
- Keep credentials, raw private chat exports, and customer personal data out of the repository and portable context.

The user explicitly chose an independent solo product. Do not revert to a partnership with the Strevo developer or treat Strevo code as this product's codebase.

If the context moves, move it as one canonical document and update this pointer. Do not maintain divergent copies.

## Product graphics

Keep all product graphic sources, export variants, and generation scripts committed to Git. Preserve both transparent and white brand assets, including inactive favicon/PNG variants, in `apps/web/public/brand/`. Switching the active icon must not delete alternatives. Record the active choice in `PROJECT_CONTEXT.md` and the brand README. Customer uploads remain private application data and must not be committed.
