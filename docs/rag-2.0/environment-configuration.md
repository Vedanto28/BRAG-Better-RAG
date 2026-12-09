# BRAG environment configuration

Local presence inspected on 2026-12-09. Values were neither printed nor changed. Presence does not prove a key is valid or a service is reachable. Render settings have **not** been inspected, so local presence must not be interpreted as Render presence.

## What is present and what is missing

| Group | Local result | Required action |
|---|---|---|
| `DATABASE_URL` | Present | Retain the existing connection privately; no production connection was tested. |
| `BETTER_AUTH_SECRET` | Present, at least 32 characters | Retain a private production secret. Do not rotate an existing secret casually: sessions may be affected. |
| `BETTER_AUTH_URL` | Present | Use the local backend origin locally; use the Vercel public origin for the current production proxy architecture. |
| `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENAI_API_KEY`, `DEEPSEEK_API_KEY` | Present; validity unverified | Existing entries are not proof of working access. A generation model name is separate from the key. Gemini also supplies legacy embeddings. |
| `GEMINI_MODEL`, `GROQ_MODEL` | Present, separate single values | User selected `gemini-3.8-flash` and `qwen/qwen3.8-27b`. Live access to these models remains unverified. |
| Google and GitHub OAuth client ID/secret pairs | Present | Optional social login. These are different from GitHub MCP credentials. |
| GitHub and Context7 MCP credentials | Present through supported aliases | Prefer `GITHUB_MCP_TOKEN` and `CONTEXT7_MCP_TOKEN` when configuring a new environment. Existing aliases still work. |
| `NODE_ENV` | Missing locally | Local default behaves as development; explicitly set `production` on Render. |
| `PORT`, `REPO_ROOT_PATH` | Present locally | Keep the local port/path. On Render use its supplied port and the actual Linux checkout path. |
| `BRAG_RETRIEVAL_MODE` | Missing | Default is `legacy`. Set `legacy` explicitly for the current deployment. Do not activate V2 yet. |
| `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, `MISTRAL_API_KEY`, `CEREBRAS_API_KEY`, `XAI_API_KEY` | Placeholder entries | Optional. Leave unset/commented until genuine credentials are available. Do not copy placeholder values to Render. |
| `GITHUB_MCP_OWNER`, `GITHUB_MCP_REPO` | Missing | Optional fallback when git remote discovery is unavailable; use `Vedanto28` and `BRAG-Better-RAG` for this repository. |
| Explicit GitHub/Context7 enable flags | Missing | Credentials currently auto-enable those providers; missing flags do not mean missing keys. Setting a flag to `false` does not override a present credential in the existing OR-based configuration. |
| Chrome enable flag, executable path and remote debugging URL | Missing | Optional, currently disabled. Chrome needs a separately provisioned browser, not an API key. A Windows executable path cannot be copied to Render. |
| Dedicated experimental Gemini key and database URL | Missing | Blocks live non-production embedding verification. User will create a new key. Do not reuse the ordinary production values. |
| Experimental authorization flags and repository identity | Missing | Intentionally absent until isolated verification/publication is separately configured. Not missing production requirements. |

Run the safe checklist again from `backend`: `npm run check:env`. It reports names, presence, placeholder status and source only. It does not validate credentials or contact services.

## Local backend/.env format

Use **one variable per line**. Replace angle-bracket placeholders privately. Do not paste this whole example over the existing file; preserve existing values. Do not put a comma between settings.

```dotenv
NODE_ENV=development
PORT=5000
BETTER_AUTH_URL=http://localhost:5000
BETTER_AUTH_SECRET=<existing-private-secret-at-least-32-characters>
DATABASE_URL=<existing-private-postgresql-connection-string>

GEMINI_API_KEY=<your-real-Gemini-key>
GEMINI_MODEL=gemini-3.8-flash
GROQ_API_KEY=<your-real-Groq-key>
GROQ_MODEL=qwen/qwen3.8-27b

BRAG_RETRIEVAL_MODE=legacy
REPO_ROOT_PATH="D:/DESKTOP CONTENT/Desktop/for employment/ai-chatBot/brag-better-rag"
```

Use the complete PostgreSQL URL obtained from the database provider, preserving its required query parameters. A generic shape is `postgresql://<user>:<password>@<host>:5432/<database>?sslmode=require`; percent-encode reserved characters in a user/password when constructing a URL manually. This is a format illustration, not a replacement connection.

Optional services, only when actually used:

```dotenv
# Google login
# GOOGLE_CLIENT_ID=<Google-OAuth-client-ID>
# GOOGLE_CLIENT_SECRET=<Google-OAuth-client-secret>

# GitHub login (separate OAuth application credentials)
# GITHUB_CLIENT_ID=<GitHub-OAuth-client-ID>
# GITHUB_CLIENT_SECRET=<GitHub-OAuth-client-secret>

# GitHub repository MCP access (separate from OAuth login)
# GITHUB_MCP_TOKEN=<private-GitHub-token-for-authorized-repository-access>
# GITHUB_MCP_OWNER=Vedanto28
# GITHUB_MCP_REPO=BRAG-Better-RAG

# Context7 documentation MCP
# CONTEXT7_MCP_TOKEN=<private-Context7-key>

# Additional generation providers: add only the providers you use
# OPENAI_API_KEY=<private-OpenAI-key>
# DEEPSEEK_API_KEY=<private-DeepSeek-key>
# ANTHROPIC_API_KEY=<private-Anthropic-key>
# OPENROUTER_API_KEY=<private-OpenRouter-key>
# MISTRAL_API_KEY=<private-Mistral-key>
# CEREBRAS_API_KEY=<private-Cerebras-key>
# XAI_API_KEY=<private-xAI-key>
```

Not all provider keys are required. At least one working generation provider is needed for generated answers; `GEMINI_API_KEY` is independently needed for the existing Gemini embedding lane. With Gemini unavailable, lexical fallback can still operate, with degraded retrieval metadata. Optional providers with unreviewed models fail closed in the V2 budget path until an exact model policy is reviewed; legacy routing is unchanged.

## Render environment format

In the backend web service, open **Environment → Add Environment Variable**. Each row has a **Key** and a **Value**. The Value contains only the value, without `KEY=`, commas or surrounding dotenv quotes. Render also supports importing dotenv lines. See [Render environment-variable instructions](https://render.com/docs/configure-environment-variables).

| Key | Value to enter privately |
|---|---|
| `NODE_ENV` | `production` |
| `NODE_VERSION` | `24.4.1` (tested project runtime) |
| `BETTER_AUTH_URL` | `https://brag-better-rag.vercel.app` |
| `BETTER_AUTH_SECRET` | Existing private production secret, at least 32 characters |
| `DATABASE_URL` | Existing private production PostgreSQL URL |
| `GEMINI_API_KEY` | Actual production Gemini credential |
| `GEMINI_MODEL` | `gemini-3.8-flash` |
| `GROQ_API_KEY` | Actual production Groq credential, if this provider is used |
| `GROQ_MODEL` | `qwen/qwen3.8-27b` |
| `BRAG_RETRIEVAL_MODE` | `legacy` |
| `REPO_ROOT_PATH` | Actual absolute Linux repository checkout path, when local repository tools are used; verify in the service environment rather than copying a Windows path |
| Optional OAuth/MCP/provider variables | Same names above, each with its own genuine value, only for enabled functionality |

Render supplies `PORT` (normally `10000`), and the server reads it; normally leave it to Render. Do not copy the local `PORT=5000` unnecessarily. See [Render port binding](https://render.com/docs/web-services#port-binding). With service root directory `backend`, the existing commands are `npm ci` to build/install and `npm start` to start. Health path: `/api/health`. This document does not modify deployment settings.

Select **Save only** if recording variables while deployment remains unapproved. The new values do not take effect until a deployment. The other save options deploy the service; no deployment has been performed by this task. The model identifiers above were checked against [Gemini model documentation](https://aistudio.google.com/docs/models/gemini-3.8-flash) and [Groq model documentation](https://console.groq.com/docs/model/qwen/qwen3.8-27b); Groq lists this Qwen model as preview. Account access, quotas and live compatibility still need verification.

## Isolated verification only: do not put these on production Render

The live harness deliberately does **not** load `backend/.env`. Supply these in a dedicated terminal process or an approved private test-runner configuration. These values must refer to a dedicated non-production Gemini credential and a disposable local PostgreSQL service.

```dotenv
BRAG_EXPERIMENTAL_LIVE_AUTHORIZED=true
BRAG_EXPERIMENTAL_GEMINI_API_KEY=<new-dedicated-non-production-key>
BRAG_EXPERIMENTAL_DATABASE_URL=postgresql://<test-user>:<test-password>@127.0.0.1:55432/brag_experimental_test

# Only if live generation is also explicitly authorized:
BRAG_EXPERIMENTAL_GENERATION_AUTHORIZED=true
BRAG_EXPERIMENTAL_GENERATION_MODEL=gemini-3.8-flash
```

Run `npm run verify:live` after provisioning the isolated schema, or add `-- --initialize-disposable-schema` for explicitly authorized creation of the experimental tables in that disposable database. The operator must provision pgvector first. Add `--generation` only for the separately authorized generation check. The harness never falls back to `DATABASE_URL` or `GEMINI_API_KEY`.

Server-side V2 publication additionally requires `BRAG_RAG_V2_AUTHORIZED=true`, `BRAG_REPOSITORY_ID=Vedanto28/BRAG-Better-RAG`, a completely staged matching generation and `BRAG_RETRIEVAL_MODE=v2` (or `shadow`). These are documented future controls, **not instructions to activate production now**. The current adapter accepts loopback disposable databases only; a hosted Render production database is intentionally rejected.

## Frontend / Vercel

Never put database passwords, authentication secrets or provider API keys into `VITE_*` variables: browser bundles expose those values. For local frontend development, optional public URLs are:

```dotenv
VITE_API_URL=http://localhost:5000/api
VITE_AUTH_URL=http://localhost:5000
```

Production frontend code uses same-origin `/api` and `window.location.origin`; the committed Vercel rewrite forwards `/api/*` to the Render backend. The current deployment does not need provider secrets or a browser-visible database URL on Vercel. Keep the public auth origin, OAuth application settings and proxy host consistent. No Vercel settings were changed.
# Phase 4 configuration additions (disabled by default)

Append separate lines in `backend/.env`; on Render enter one variable name/value per environment row without quotes, commas or the `NAME=` prefix in the value. Never commit the actual file. These are configuration examples, not authorization to activate this draft:

```dotenv
BRAG_RETRIEVAL_MODE=legacy
BRAG_LOCAL_ANSWERS_ENABLED=false
BRAG_LOCAL_RELEASE_AUTHORIZED=false
BRAG_LOCAL_ESCALATION_ENABLED=false
# Optional pin: copy the validated release identity from npm run validate:release
# BRAG_LOCAL_RELEASE_IDENTITY=<validated SHA-256 identity>
```

Accepted local answers require no provider key, embedding key, database URL or MCP token. Optional escalation uses the existing provider/MCP settings below; repository investigation additionally requires `BRAG_REPOSITORY_ID=owner/repository` configured by the server operator.

For separately authorized **local non-production** embedding preparation only, use dedicated values. The Gemini key is currently missing/not yet created. Do not reuse production credentials or set these execution flags on Render for this PR:

```dotenv
BRAG_EXPERIMENTAL_LIVE_AUTHORIZED=false
BRAG_EXPERIMENTAL_GEMINI_API_KEY=<dedicated non-production key>
BRAG_EXPERIMENTAL_DATABASE_URL=<explicit loopback isolated PostgreSQL URL>
BRAG_EXPERIMENTAL_MAX_EMBEDDING_REQUESTS=<positive integer approved per run>
BRAG_EXPERIMENTAL_MAX_COST_USD=<positive decimal approved per run>
BRAG_EXPERIMENTAL_INPUT_PRICE_PER_MILLION=<positive independently verified unit price>
```

Place each real generation model on its own line, for example `GEMINI_MODEL=gemini-3.8-flash` and `GROQ_MODEL=qwen/qwen3.8-27b`; model identifiers do not replace API keys or prove provider availability. No model/key values in your existing `.env` were changed by this implementation. `npm run check:env` reports existing required-variable presence without exposing values; `npm run plan:knowledge-embeddings` performs an offline dry run. Native 768-dimensional `gemini-embedding-001` remains the experimental embedding specification.
