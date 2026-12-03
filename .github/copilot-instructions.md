# LARA Repository - Git Branching & Commit Rules (Team Slytherin)

## 1. Strict Branch Protection Rules
- NEVER commit or push directly to `main` or `develop`.
- Before staging, committing, or pushing any changes, ALWAYS check `git branch --show-current` and `git status --porcelain`.
- If the active branch is `main` or `develop`, STOP and switch to the appropriate feature branch matching the modified files before committing.
- When a pull request is requested, target `develop`.

## 2. File-Path-to-Branch Routing Matrix
| Modified Path(s) | Target Branch | Owner |
| :--- | :--- | :--- |
| `packages/code-analyzer/parser/**` | `feat/analyzer-treesitter-parser` | Shaffana |
| `packages/code-analyzer/verifier/**` | `feat/analyzer-llm-playwright` | Shaffana |
| `packages/guidance-backend/agent/nlu/**` | `feat/agent-intent-classifier` | Fernando A.R.S.P |
| `packages/guidance-backend/agent/engine/**` | `feat/agent-state-machine` | Fernando A.R.S.P |
| `packages/web-sdk/src/ui/**`, `packages/web-sdk/src/dom/**` | `feat/sdk-lara-overlay` | Praveen R. |
| `packages/web-sdk/src/voice/**` | `feat/sdk-hey-lara-voice` | Praveen R. |
| `packages/guidance-backend/api/**`, `packages/guidance-backend/db/**`, `docker-compose.yml` | `feat/platform-db-pgvector` | Kirushanth |
| `packages/admin-portal/**`, `demos/demo-shop/**` | `feat/admin-portal-demoshop` | Kirushanth |
| `docs/**` | `docs/uml-and-integration-spec` | All Members |

## 3. Git Actions by Request
- Stage, commit, push, or create or update a pull request only when the user explicitly requests that action.
- Before committing, verify that the staged files contain no `.env` files or secrets.
