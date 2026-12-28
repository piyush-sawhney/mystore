# Documentation

Welcome! These guides explain the codebase in plain language, with diagrams
where a picture is clearer than a paragraph.

> The product name and public domain are **not final**. They come from
> runtime environment variables - `APP_NAME` / `PUBLIC_BASE_URL` and the
> branding/legal values on the backend, which inject them into the SPA and the
> PWA manifest. `VITE_APP_NAME` / `VITE_APP_BASE_URL` are only build-time
> fallbacks. "MyStore" and `app.in` are the current placeholders.

## Where to start

| If you are... | Read |
|---|---|
| A shop owner or team member | [User guide](03-user-guide.md) - step-by-step, no jargon |
| A developer new to the code | [How the app works](02-how-the-app-works.md) → [Data model](01-data-model.md) → [Local development](04-local-development.md) |
| Setting up a server | [Deployment](05-deployment.md) |
| Looking for a specific detail | the [reference](#reference-details) table below |

## Main guides

| Document | What it answers |
|---|---|
| [01 - Data model](01-data-model.md) | What information do we store, how is it connected, and what does the database itself enforce? |
| [02 - How the app works](02-how-the-app-works.md) | What does the app do, who uses it, and what are the moving parts? |
| [03 - User guide](03-user-guide.md) | How do I actually use the shop, step by step? |
| [04 - Local development](04-local-development.md) | How do I set it up, seed demo data, run it, test it and change it? |
| [05 - Deployment](05-deployment.md) | How do I run this on a test server or in production with Docker Compose? |
| [06 - Admin](06-admin.md) | How do I set up and use the founder console, and how is it secured? |

## Reference details

| Document | What it answers |
|---|---|
| [Payments](reference/payments.md) | How does Razorpay billing work, and how do I test it in sandbox? |
| [Testing](reference/testing.md) | How do I know it still works? |
| [Login security](reference/auth-security.md) | Is signup/login secure? What is still missing? |
| [Design system](reference/design-system.md) | Spatial Layers: glass/depth materials, elevation, colours, type and controls. |
| [PWA roadmap](reference/pwa-roadmap.md) | Which native-feeling features exist, and what comes next? |
| [Highlighted shares](reference/highlighted-shares.md) | How do "Share picks" links and their WhatsApp previews work? |
| [Message templates](reference/message-templates.md) | Which WhatsApp / SMS texts are sent, with which placeholders and defaults? |
| [Demo accounts](reference/demo-data.md) | Which demo shops exist and what does each one exercise? |

## The one-paragraph version

MyStore is a small-business companion for Indian shop owners: a digital
register (Khata), an item catalog, order taking, a shareable shop page, and
simple money tracking. A React web app (installable as a PWA) talks to a
FastAPI backend, which stores everything in PostgreSQL 19. Each shop's data is
kept separate in the database itself, and the whole thing is designed to feel
like WhatsApp and a paper register rather than enterprise software.

## Repository at a glance

```text
mystore/
├── backend/        FastAPI app, SQL migrations, PostgreSQL config
├── frontend/       React 19 + Tailwind v4 PWA (workspace, storefront, tracking)
├── api-tests/      Black-box HTTP test suite (no app imports, no DB access)
├── tests/          Backend unit + integration tests
├── infra/          Dockerfiles and Docker Compose stacks (dev + production)
├── docs/           This documentation (and the original specification prompts)
└── .github/        CI workflow
```
