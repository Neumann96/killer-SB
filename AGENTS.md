# Project context and handoff

## Hosting stopped on 2026-11-25

The founder explicitly stopped Flowbot and requested that remaining changes be pushed to GitHub and the platform removed from the VPS. Web, Telegram worker, pgAdmin, backup timer and the dedicated PostgreSQL cluster are inactive and masked; active application files were removed after a verified private backup. Former public hosts return HTTP 410. The deployment key was revoked and the GitHub workflow now runs checks only, including manual runs. The database files and private recovery archives are retained. See `PROJECT_CONTEXT.md` and `docs/RETIREMENT.md`. Do not resume development, local pollers or hosting automatically; await a new request from the founder. The earlier milestone and release notes below are historical.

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

## Active workspace

The user moved ongoing work here on 2026-10-23. This directory is the active Flowbot checkout:
`C:/Users/karac/OneDrive/Документы/ChatGPT/flowbot`.

Both source chats, «Найти нишу для SEO-проекта» and «Продолжить SEO-проект», have been read through their first turns. Their product decisions and implementation history are preserved in `PROJECT_CONTEXT.md`; start with its current overview, then read the remaining context before product work.

Work in this checkout. The old checkout under `C:/Users/karac/Documents/Codex/2026-10-21/new-chat/outputs/killer-SB` is a historical location; its context and chat instructions redirect here. Do not resume product edits there or create a second canonical context.

The transfer included tracked source, documentation, graphic assets and Git history. Dependencies, build output, private environment files and runtime data were not copied. Before a future local run, prepare the ignored environment and dependencies and verify the existing database/bot state. Do not start another Telegram poller against the production bot.

The arrow-layer task is complete according to the recorded release verification. Subsequent tasks and their current verification/deployment status are recorded in PROJECT_CONTEXT.md. Dependencies have been installed here. On the founder's later explicit request, a first broadcast sender and a bounded pool of four tasks were implemented; large-scale capacity tests remain unfinished. The latest broadcast-delivery browser QA uses only web on port 3001 and synthetic data in ignored work/broadcast-delivery-qa, with a mock Telegram transport and no real token/poller. Earlier routes/broadcasts QA is in work/routes-broadcasts-qa. See PROJECT_CONTEXT.md for active process, commit and release status; do not assume local QA is production or start a Telegram poller against the production bot. Update the context after meaningful changes.

## Release cadence

The user explicitly changed the release policy on 2026-10-23: accumulate updates in commits and deploy a batch only when the user asks. Do not deploy each small change. Pushes to main run checks only; the production deploy step requires a manually dispatched workflow. Do not dispatch it without a user request to deploy the batch. Keep local/committed/pushed changes distinct from the deployed production release in PROJECT_CONTEXT.md. Obsolete push-only check runs may cancel one another; production deployments must not cancel one another.

## Built-in browser stability

On 2026-10-23, read-only diagnosis found four main/browser-process crash reports in the Windows desktop app, each immediately following built-in browser tab teardown and a `Tab ... is not part of browser session ...` error. This is a likely app-level trigger; no native dump was available to establish the underlying defect. Avoid explicit `close()` calls on built-in browser QA tabs for now. Reuse tabs; when a tab is needed for continued UI work, preserve it through the documented handoff mechanism. Do not deliberately reproduce the crash. The workaround is not a verified application fix. The private diagnostic summary is `C:/Users/karac/.codex/diagnostics/codex-browser-crashes-2026-10-23.md`; raw app logs stay outside the repository.

## Product graphics

Keep all product graphic sources, export variants, and generation scripts committed to Git. Preserve both transparent and white brand assets, including inactive favicon/PNG variants, in `apps/web/public/brand/`. Switching the active icon must not delete alternatives. Record the active choice in `PROJECT_CONTEXT.md` and the brand README. Customer uploads remain private application data and must not be committed.
