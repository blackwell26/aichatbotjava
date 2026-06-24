# AGENTS.md — AI Customer Service Chatbot

## Project Overview

Multi-module AI customer service chatbot with RAG (Retrieval-Augmented Generation). An Angular 17 web UI sends chat requests to a Spring Boot 3.2 API gateway, which retrieves relevant context from a Qdrant vector database and sends it alongside conversation history to a locally-hosted Ollama LLM (llama3.2) for response generation.

**Repo**: `aichatbotjava` | **Status**: Early/medium stage — ingestion pipeline complete, backend scaffolded, frontend scaffolded, K8s/docker/monitoring stubbed.

---

## Architecture

```
Browser (Angular Chat_UI :4200)
  │ POST /api/v1/chat
  ▼
API Gateway (Spring Boot 3 :8000)
  │
  ├── ChatController → ChatService → PromptSanitiser
  │                                → SessionService (Caffeine cache)
  │                                → EmbeddingService → Ollama /api/embeddings
  │                                → VectorRepository → Qdrant gRPC :6334
  │                                → RagPipeline (build context + prompt)
  │                                → OllamaClient → Ollama /api/generate :11434
  │
  │  GET /api/v1/health → probes Ollama + Qdrant
  │  GET /actuator/prometheus → Micrometer metrics
  │
  └── Ingestion Pipeline (Python CLI, offline) → Qdrant
```

**Key flow** per request: validate → sanitise → get/create session → embed query → search vectors → build prompt with context → call LLM → append turn → return response.

---

## Directory Structure

| Directory | Purpose | Status |
|---|---|---|
| `client/chat-ui/` | Angular 17 web frontend | Scaffolded (default AppComponent only) |
| `backend/api-gateway/` | Spring Boot 3.2 backend (Gradle) | Scaffolded (main class + config only) |
| `ingestion/` | Python document ingestion CLI | Fully implemented |
| `k8s/` | Kubernetes manifests | Empty dirs per service |
| `docker/` | Docker Compose + Dockerfiles | Empty |
| `monitoring/` | Grafana provisioning | Stubbed (empty dirs) |
| `specs/` | Requirements, design, tasks | Complete reference docs |
| `backend/` | (Unknown/unused) | Empty |
| `frontend/` | (Unknown/unused) | Empty |

---

## Commands

### Angular UI (`chat-ui/`)

| Command | Action |
|---|---|
| `npm start` | Dev server on `http://localhost:4200` |
| `npm test` | Karma/Jasmine tests |
| `npm run build` | Production build to `dist/chat-ui/browser` |

### Spring Boot Gateway (`backend/api-gateway/`)

```bash
./gradlew bootRun          # Start dev server on :8000
./gradlew test             # JUnit 5 tests
./gradlew bootJar          # Build fat JAR (chatbot-api.jar)
./gradlew build            # Full build + tests
```

### Ingestion Pipeline (`ingestion/`)

```bash
pip install -r requirements.txt
python main.py /path/to/documents
python main.py /path/to/documents --chunk-size 512 --overlap 50
```

---

## Code Conventions & Patterns

### Spring Boot (Java 21, Gradle KTS)

- **Build file**: `backend/api-gateway/build.gradle.kts` (Kotlin DSL)
- **Package**: `com.company.chatbot`
- **Module structure**: `controller/`, `service/`, `repository/`, `security/`, `config/`, `model/`, `exception/` (see `specs/design.md §2` for the full class list)
- **Configuration**: Typed `@ConfigurationProperties(prefix = "app")` records via `AppProperties.java`; all values overrideable via env vars (see `application.yml`)
- **Virtual threads**: Enabled via `spring.threads.virtual.enabled=true` — Spring MVC on servlet stack with virtual threads (not WebFlux)
- **HTTP client**: Spring `RestClient` (synchronous, designed for virtual threads) — but `build.gradle.kts` includes WebFlux dependency (legacy, may replace)
- **Session store**: Caffeine in-process cache (not Redis), TTL-based expiry
- **Error handling**: `@RestControllerAdvice` returning RFC 7807 `ProblemDetail`
- **Rate limiting**: Bucket4j token-bucket filter per client IP
- **Security**: CORS config, 32KB max body, prompt injection regex filter
- **Logging**: Structured JSON via Logstash encoder, never log message content
- **Test**: JUnit 5 + Mockito + Testcontainers (Qdrant/Ollama containers)
- **Java toolchain**: Currently targets Java **25** in `backend/api-gateway/build.gradle.kts` (design says Java 21 — may need downgrade)
- **Qdrant client**: Uses `io.qdrant:client:1.9.1` gRPC client (not HTTP REST)
- **`application.yml`** is at `backend/api-gateway/src/main/resources/application.yml` — adds config keys not in design (e.g., `management.endpoint.health.show-details: never`)

### Angular (Standalone Components, No NgModules)

- **Framework**: Angular 17, standalone components (no `NgModule`)
- **Builder**: `@angular-devkit/build-angular:application` (esbuild-based, not Webpack)
- **Styling**: CSS (not SCSS/Sass)
- **Markdown rendering**: `ngx-markdown` on assistant messages only
- **Component tree**: `AppComponent → ChatComponent → MessageComponent`
- **Data flow**: `ChatComponent` holds `messages: ChatMessage[]` and `sessionId` in `sessionStorage`
- **Loading**: Push placeholder message, replace on response/error
- **Character limit**: 2,000 chars (not 10,000 as in API)
- **Enter key**: Submits unless Shift held
- **Tests**: Karma + Jasmine (configured in `angular.json`)

### Ingestion Pipeline (Python)

- **CLI framework**: `click` with `@click.command`
- **Chunking**: `tiktoken` (cl100k_base encoding), configurable 64–2048 token chunks with 0–50% overlap
- **Parsing**: `pypdf` for PDF, built-in for `.txt`/`.md`; lazy imports
- **Embedding**: `ollama` Python client, returns `None` on failure (logs warning, stores chunk without vector)
- **Vector store**: `qdrant-client` HTTP with filter-based delete-by-source and upsert
- **Error handling**: Non-fatal errors log + continue; fatal errors (VectorDbError, unexpected) halt with `SystemExit(1)`
- **Summary**: Prints table to stdout on completion

---

## Gotchas & Non-Obvious Patterns

- **Java version mismatch**: `backend/api-gateway/build.gradle.kts` sets `JavaLanguageVersion.of(25)` but design doc says Java 21 LTS. Java 25 doesn't exist as LTS — this is likely intended to be 21 and will fail on most systems.
- **Qdrant client dependency**: `backend/api-gateway/build.gradle.kts` uses `io.qdrant:client:1.9.1` but the official Maven artifact is `io.qdrant:qdrant-client`. The listed artifact may not resolve.
- **WebFlux dependency included** in `backend/api-gateway/build.gradle.kts` but design says to use `RestClient` (blocking, servlet stack with virtual threads). `spring-boot-starter-webflux` pulls in Netty and reactive stack — may conflict with the servlet stack.
- **Design doc discrepancies**: The design at `specs/design.md` is the authoritative source but may not perfectly match `build.gradle.kts` or `application.yml`. Cross-reference when implementing.
- **Session is in-memory only** via Caffeine — all sessions lost on restart. No Redis/DB persistence.
- **All config via env vars**: The `application.yml` defaults are for local dev. In K8s, every value must be overridden.
- **`backend/` and `frontend/` dirs** at root are empty and unused — don't add code there. The real frontend is `client/chat-ui/`, the real backend is `backend/api-gateway/`.
- **k8s/ and docker/ dirs** exist per service but are empty stubs — manifests and compose files need to be created.
- **Ingestion pipeline** only connects to Qdrant via HTTP (not gRPC) and defaults to `http://qdrant:6333` — different from the API gateway which uses Qdrant gRPC on 6334.
- **Gradle wrapper** is committed — always use `./gradlew`, never system Gradle.
- **Ollama server** is assumed to be at `192.168.1.88:11434` on the local network — not localhost.

---

## Testing

### Angular
```bash
cd client/chat-ui && npm test
```
Karma with Jasmine 5. Uses `karma-chrome-launcher` — requires Chrome/Chromium installed.

### Spring Boot
```bash
cd backend/api-gateway && ./gradlew test
```
JUnit 5 platform. Tests under `src/test/java/com/company/chatbot/`. Testcontainers for Qdrant and Ollama integration tests.

### Ingestion
No formal test framework. Manual testing via CLI.

---

## Reference Documents

- `specs/requirements.md` — All 10 requirements with detailed acceptance criteria
- `specs/design.md` — Complete technical design with component specs, data models, config, Dockerfiles
- `specs/tasks.md` — Implementation task list with dependencies (3 epics, ~40 tasks)

The specs are unusually thorough — read them before making architectural decisions.
