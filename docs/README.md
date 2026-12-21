# Documentation

Welcome! These guides explain the codebase in plain language, with diagrams
where a picture is clearer than a paragraph.

> The product name and public domain are **not final**. They come from
> environment variables - `APP_NAME` / `PUBLIC_BASE_URL` on the backend and
> `VITE_APP_NAME` / `VITE_APP_BASE_URL` on the frontend. "MyStore" and
> `app.in` are only the current placeholders.

| Document | What it answers |
|---|---|
| [Software overview](software.md) | What does the app do? Who uses it? What are the moving parts? |
| [Data models](data-models.md) | What information do we store, and how is it connected? |
| [Development](development.md) | How do I set it up, run it, and change it? |
| [Payments](payments.md) | How does Razorpay billing work, and how do I test it in sandbox? |
| [Testing](testing.md) | How do I know it still works? |
| [Founder admin](admin.md) | How do I reach the admin API? |
| [Login security](auth-security.md) | Is signup/login secure? What is still missing? |
| [Design system](design-system.md) | What do the colours and type sizes mean? |
| [PWA roadmap](pwa-roadmap.md) | Which native-feeling features exist, and what comes next? |
| [Highlighted shares](highlighted-shares.md) | How do "Share picks" links and their WhatsApp previews work? |
| [Message templates](message-templates.md) | Which WhatsApp / SMS texts are sent, with which placeholders and defaults? |

## The one-paragraph version

MyStore is a small-business companion for Indian shop owners: a digital
register (Khata), an item catalog, order taking, a shareable shop page, and
simple money tracking. A React web app (installable as a PWA) talks to a
FastAPI backend, which stores everything in PostgreSQL 18. Each shop's data is
kept separate in the database itself, and the whole thing is designed to feel
like WhatsApp and a paper register rather than enterprise software.

## Repository at a glance

```text
mystore/
├── backend/        FastAPI app, SQL migrations, PostgreSQL config
├── frontend/       React 19 + Tailwind v4 PWA (workspace, storefront, tracking)
├── api-tests/      Black-box HTTP test suite (no app imports, no DB access)
├── tests/          Backend unit + integration tests
├── infra/          Dockerfile and docker-compose stack
├── docs/           This documentation (and the original specification prompts)
└── .github/        CI workflow
```
