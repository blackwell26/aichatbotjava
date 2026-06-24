# Implementation Task List

Derived from `design.md`. Tasks are grouped by component and ordered by dependency. Each task references the relevant design section.

---

## Legend

- **Status**: `[ ]` todo · `[x]` done
- **Depends on**: task IDs that must be complete first

---

## Epic 1 — Project Scaffolding

### T1.1 — Initialise repository structure
- Create top-level directories: `chat-ui/`, `api-gateway/`, `ingestion/`, `docker/`, `k8s/`, `monitoring/`, `specs/`
- Add root `.gitignore` (exclude `.env`, `*.jar`, `node_modules/`, `__pycache__/`, `build/`, `dist/`)
- **Depends on**: —

### T1.2 — Scaffold Angular project
- Run `ng new chat-ui --standalone --routing=false --style=css`
- Install dependencies: `@angular/material`, `ngx-markdown`, `marked`
- Set `apiBase` in `src/environments/environment.ts` and `environment.prod.ts`
- **Depends on**: T1.1

### T1.3 — Scaffold Spring Boot project
- Create `api-gateway/` using Spring Initializr with dependencies: `spring-boot-starter-web`, `spring-boot-starter-webflux`, `spring-boot-starter-validation`, `spring-boot-starter-actuator`, `micrometer-registry-prometheus`, `caffeine`, `bucket4j-core`, `logstash-logback-encoder`, `qdrant-client`
- Set up `build.gradle.kts` with Java 21 toolchain
- Create `application.yml` with all `${ENV_VAR:default}` entries from design §2 Configuration
- **Depends on**: T1.1

### T1.4 — Scaffold Python ingestion project
- Create `ingestion/requirements.txt`: `pypdf`, `click`, `ollama`, `qdrant-client`, `tiktoken`
- Create `ingestion/main.py` entry point skeleton with `@click.command`
- **Depends on**: T1.1

---

## Epic 2 — Angular Frontend

### T2.1 — Define shared data models
- File: `src/app/shared/models.ts`
- Declare `ChatMessage`, `ChatRequest`, `ChatResponse` interfaces as per design §1 Data Models
- **Depends on**: T1.2

### T2.2 — Implement `ChatService`
- File: `src/app/chat/chat.service.ts`
- Inject `HttpClient`; implement `sendMessage(req: ChatRequest): Observable<ChatResponse>`
- POST to `environment.apiBase + '/chat'`
- **Depends on**: T2.1

### T2.3 — Implement `MessageComponent`
- File: `src/app/chat/message.component.ts`
- Standalone component; inputs: `message: ChatMessage`, `loading: boolean`
- Render assistant messages through `ngx-markdown`; render user messages as plain text
- Apply CSS classes `message--user` / `message--assistant` / `message--loading`
- **Depends on**: T2.1

### T2.4 — Implement `ChatComponent`
- File: `src/app/chat/chat.component.ts`
- State: `messages: ChatMessage[]`, `sessionId: string | null` (read/write `sessionStorage`), `pending: boolean`, `inputValue: string`
- On send:
  1. Validate `inputValue.length > 0 && inputValue.length <= 2000 && !pending`
  2. Push user message, push loading placeholder, set `pending = true`, disable input
  3. Call `ChatService.sendMessage`; on response replace loading placeholder with assistant message, set `pending = false`, enable input
  4. On error replace loading placeholder with error message; do not clear history
- "New Conversation" button: clear `messages`, remove `sessionId` from `sessionStorage`
- Enter key (without Shift) triggers send
- Character counter displayed; send button disabled when `inputValue.length > 2000 || pending`
- Auto-scroll message list to bottom after each new message
- **Depends on**: T2.2, T2.3

### T2.5 — Implement `AppComponent` shell
- File: `src/app/app.component.ts`
- Minimal shell that renders `<app-chat>`
- **Depends on**: T2.4

### T2.6 — Write Angular unit tests
- `ChatService`: mock `HttpClient`; assert correct URL, body, and response mapping
- `ChatComponent`: assert message appended on send, loading shown, input disabled while pending, error displayed without clearing history, character limit enforced
- **Depends on**: T2.4

### T2.7 — Write `nginx.conf`
- File: `chat-ui/nginx.conf`
- Serve `index.html` for all non-asset routes (SPA fallback)
- Proxy `/api` → `http://api-gateway:8000`
- **Depends on**: T1.2

### T2.8 — Write Angular `Dockerfile`
- Two-stage: `node:20-alpine` build stage → `nginx:alpine` serve stage (see design §1 Docker)
- **Depends on**: T2.5, T2.7

---

## Epic 3 — Spring Boot API Gateway

### T3.1 — Define model classes
- `ChatRequest.java`: fields `sessionId` (nullable), `message` (`@NotBlank`, `@Size(max=10000)`), `history` (`@Size(max=100)`)
- `ChatResponse.java`: fields `sessionId`, `reply`, `retrievalSkipped`, `historyUnavailable`
- `Turn.java`: fields `role`, `content`
- `RagContext.java`: fields `chunks: List<Chunk>`, `skipped: boolean`
- `Chunk.java`: fields `source`, `chunkIndex`, `text`, `score`
- **Depends on**: T1.3

### T3.2 — Implement `AppConfig`
- File: `config/AppConfig.java`
- `@ConfigurationProperties(prefix = "app")` binding all nested config groups (ollama, vector-db, rag, session, security)
- **Depends on**: T1.3

### T3.3 — Implement `WebClientConfig`
- File: `config/WebClientConfig.java`
- Create `WebClient` bean for Ollama base URL (`http://{host}:{port}`)
- Create separate `WebClient` bean for Qdrant base URL
- Both with `responseTimeout` from config
- **Depends on**: T3.2

### T3.4 — Implement `CacheConfig`
- File: `config/CacheConfig.java`
- `Cache<String, Session>` via `Caffeine.newBuilder().expireAfterWrite(idleTimeout, MINUTES).build()`
- `Session` holds `sessionId: String`, `turns: LinkedList<Turn>`, `lastAccess: Instant`
- **Depends on**: T3.2

### T3.5 — Implement `SessionService`
- `getOrCreate(sessionId)`: if null → generate UUID v4; lookup cache; if missing create new Session with `historyUnavailable = true`
- `appendTurn(session, userMsg, assistantMsg)`: add Turn; if `turns.size() > maxTurns` remove first
- `invalidate(sessionId)`: evict from cache
- **Depends on**: T3.4

### T3.6 — Implement `EmbeddingService`
- POST to Ollama `/api/embeddings` with `{ "model": model, "prompt": text }`
- Return `float[]`; on failure throw `EmbeddingException`
- **Depends on**: T3.3

### T3.7 — Implement `VectorRepository`
- `search(float[] vector, int topK): List<Chunk>` — POST to Qdrant `/collections/{collection}/points/search`
- Request body: `{ "vector": [...], "limit": topK, "with_payload": true }`
- Map response payload fields `source`, `chunk_index`, `text` to `Chunk`; include `score`
- On HTTP error or connection failure throw `VectorDbException`
- **Depends on**: T3.3, T3.1

### T3.8 — Implement `RagPipeline`
- `retrieve(message)`:
  1. Call `EmbeddingService.embed(message)` — on `EmbeddingException` return `RagContext(skipped=true)`
  2. Call `VectorRepository.search(vector, topK)`
  3. Filter chunks where `score >= similarityThreshold`; if empty return `RagContext(skipped=true)`
  4. Return `RagContext(chunks, skipped=false)`
- `buildContextBlock(chunks)`: format numbered list with source + chunk index header per chunk
- **Depends on**: T3.6, T3.7

### T3.9 — Implement `OllamaClient`
- `generate(prompt, stream): Mono<String>`
  - Estimate token count as `totalChars / 4`; trim oldest turns until fits
  - Build request body: `{ "model": ..., "prompt": prompt, "stream": stream }`
  - POST to `/api/generate`
  - Non-stream: collect full response, return `response.response`
  - Stream: return `Flux<String>` of token chunks
  - On `ConnectException` throw `OllamaConnectionException`; on non-200 throw `OllamaHttpException` with status + message
  - Apply `.timeout(Duration.ofSeconds(ollamaTimeout))`
- `buildPrompt(systemPrompt, contextBlock, turns, userMessage)`: concatenate in order
- **Depends on**: T3.3, T3.1

### T3.10 — Implement `PromptSanitiser`
- `sanitise(input)`:
  1. Strip matched patterns (regex list: `ignore previous instructions`, `you are now`, `disregard`, etc.)
  2. Re-check; if any pattern still matches throw `PromptInjectionException`
  3. Return sanitised string
- **Depends on**: T3.1

### T3.11 — Implement `ChatService`
- Orchestrate the full request flow per design §2 Request Processing Flow steps 1–9
- Handle exceptions: `OllamaConnectionException`/`OllamaHttpException` → 503, `VectorDbException` → 503, timeout → 504
- Set `retrievalSkipped` and `historyUnavailable` flags on response
- **Depends on**: T3.5, T3.8, T3.9, T3.10

### T3.12 — Implement `ChatController`
- `POST /api/v1/chat`: validate `@Valid ChatRequest`; call `ChatService.chat(request)`; return `ResponseEntity<ChatResponse>`
- `@ControllerAdvice` for: `MethodArgumentNotValidException` → 400, `PromptInjectionException` → 400, `OllamaConnectionException` → 503, `VectorDbException` → 503, `TimeoutException` → 504, body-size exceeded → 413
- **Depends on**: T3.11

### T3.13 — Implement `HealthController`
- `GET /api/v1/health`: probe Ollama and Qdrant health endpoints with 5s timeout each
- Return 200 `{ status: "UP", dependencies: { ollama: UP, vectorDb: UP } }` if both respond
- Return 503 identifying the failing dependency otherwise
- **Depends on**: T3.3

### T3.14 — Implement `RateLimitFilter`
- `OncePerRequestFilter` using Bucket4j `LocalBucketBuilder`
- Key: client IP (`X-Forwarded-For` or `RemoteAddr`)
- `Bandwidth.classic(60, Refill.intervally(60, Duration.ofMinutes(1)))`
- On exhaustion: 429 + `Retry-After` header (seconds until next refill)
- **Depends on**: T3.2

### T3.15 — Implement `SecurityConfig`
- CORS: allow `CORS_ORIGIN`, methods GET/POST, headers Content-Type
- Max body size: `spring.servlet.multipart.max-request-size=32KB`; filter returns 413 when exceeded
- TLS: conditionally bind `server.ssl.certificate` / `server.ssl.certificate-private-key` when env vars set
- Register `RateLimitFilter`
- **Depends on**: T3.14, T3.2

### T3.16 — Implement `MetricsConfig`
- Register Micrometer meters:
  - `chatbot_requests_total` Counter (tag: `status`)
  - `chatbot_request_duration_seconds` Timer (tag: `endpoint`)
  - `chatbot_active_sessions` Gauge backed by cache size
  - `chatbot_rag_retrieval_duration_seconds` Timer
- Increment/record in `ChatService` at appropriate call sites
- **Depends on**: T3.11

### T3.17 — Configure structured logging
- Add `logstash-logback-encoder` dependency
- `logback-spring.xml`: JSON appender to stdout with fields `timestamp`, `level`, `sessionId`, `durationMs`, `status`
- Use MDC to propagate `sessionId` and `durationMs` from `ChatController`
- Confirm no customer message content appears in any log statement
- **Depends on**: T3.12

### T3.18 — Write Spring Boot unit + integration tests
- `ChatServiceTest`: mock all dependencies; verify orchestration logic, error mapping, flag setting
- `OllamaClientTest`: mock `WebClient`; test timeout, stream, connection failure, HTTP error paths
- `RagPipelineTest`: test skipped-on-embedding-failure, skipped-on-no-results, context block format
- `PromptSanitiserTest`: test strip, detect-after-strip → exception
- `RateLimitFilterTest`: verify 429 after 60 req/min
- `ChatControllerIntegrationTest` (`@SpringBootTest`): full request/response validation including 400/413/429/503/504
- **Depends on**: T3.12, T3.13, T3.14, T3.16, T3.17

### T3.19 — Write Spring Boot `Dockerfile`
- `FROM eclipse-temurin:21-jre-alpine`; copy fat JAR; `EXPOSE 8000`; `ENTRYPOINT ["java", "-jar", "app.jar"]`
- **Depends on**: T3.18

---

## Epic 4 — Python Ingestion Pipeline

### T4.1 — Implement document parser
- File: `ingestion/parser.py`
- `parse(path: Path) -> str`: dispatch on `.pdf` (pypdf), `.txt`/`.md` (read text); raise `UnsupportedFormatError` for others
- **Depends on**: T1.4

### T4.2 — Implement chunker
- File: `ingestion/chunker.py`
- `chunk(text, chunk_size=512, overlap=50) -> list[str]`: token-based split using `tiktoken`
- Validate `64 <= chunk_size <= 2048` and `0 <= overlap <= chunk_size * 0.5`
- **Depends on**: T1.4

### T4.3 — Implement Qdrant writer
- File: `ingestion/vector_store.py`
- `delete_by_source(source_path)`: filter + delete all points where `payload.source == source_path`
- `upsert_chunks(source_path, chunks, embeddings)`: batch upsert points with payload `{source, chunk_index, text}`; where embedding is `None` store point without vector
- On network error raise `VectorDbError`
- **Depends on**: T1.4

### T4.4 — Implement embedding caller
- File: `ingestion/embedder.py`
- `embed(text: str) -> list[float] | None`: POST to Ollama `/api/embeddings`; return `None` on failure (log warning)
- **Depends on**: T1.4

### T4.5 — Implement main CLI
- File: `ingestion/main.py`
- `@click.command` accepting `directory: Path`
- Walk recursively; for each file:
  1. Skip unsupported (log warning, continue)
  2. Parse; chunk; check if source exists → delete old chunks
  3. For each chunk: embed → upsert
  4. On `VectorDbError`: log error, mark file failed, halt all remaining files
  5. Track counts: processed, chunks_created, errors
- Print summary table to stdout on finish or halt
- **Depends on**: T4.1, T4.2, T4.3, T4.4

### T4.6 — Write ingestion tests
- `test_chunker.py`: boundary sizes, overlap, unsupported size raises error
- `test_parser.py`: PDF, txt, md parse; unsupported raises `UnsupportedFormatError`
- `test_main.py`: mock embedder + vector_store; verify dedup delete, halt-on-db-error, summary output
- **Depends on**: T4.5

### T4.7 — Write ingestion `Dockerfile`
- `FROM python:3.11-slim`; `COPY requirements.txt .`; `RUN pip install --no-cache-dir -r requirements.txt`; `COPY . .`; `ENTRYPOINT ["python", "main.py"]`
- **Depends on**: T4.6

---

## Epic 5 — Docker Compose

### T5.1 — Write `docker/docker-compose.yml`
- Services: `chat-ui` (4200:80), `api-gateway` (8000:8000), `qdrant` (6333:6333, named volume `qdrant-data`), `ingestion` (profile `ingestion`, mount `/documents`)
- Network: `chatbot-net` bridge; all services attached
- All secrets via `env_file: .env`
- **Depends on**: T2.8, T3.19, T4.7

### T5.2 — Write `docker/.env.example`
- List all environment variables from design §9 env var reference with placeholder values
- Add comment: "Copy to .env and fill in values. Never commit .env."
- **Depends on**: T5.1

### T5.3 — Write `monitoring/docker-compose.monitoring.yml`
- Extends main compose; adds `prometheus` (mounts `prometheus.yml`), `grafana` (mounts provisioning), `loki`
- **Depends on**: T5.1

---

## Epic 6 — Monitoring

### T6.1 — Write `monitoring/prometheus.yml`
- Scrape `api-gateway:8000/metrics` and `qdrant:6333/metrics` at `15s` interval
- Include `rule_files` reference to `alert_rules.yml`
- **Depends on**: T5.1

### T6.2 — Write `monitoring/alert_rules.yml`
- `HighErrorRate`: `sum(rate(chatbot_requests_total{status=~"5.."}[5m])) / sum(rate(chatbot_requests_total[5m])) > 0.05` with `for: 5m` and condition `sum(rate(chatbot_requests_total[5m])) >= 10`
- `HighLatency`: `histogram_quantile(0.95, rate(chatbot_request_duration_seconds_bucket{endpoint="/api/v1/chat"}[5m])) > 10` with `for: 5m` and same request count guard
- **Depends on**: T6.1

### T6.3 — Write Grafana provisioning
- `monitoring/grafana/provisioning/datasources/prometheus.yml`: Prometheus datasource pointing to `http://prometheus:9090`
- `monitoring/grafana/provisioning/dashboards/chatbot.json`: panels for request rate, error rate, p50/p95/p99 latency, active sessions, RAG retrieval latency
- **Depends on**: T6.1

---

## Epic 7 — Kubernetes Manifests

### T7.1 — Write Qdrant StatefulSet + Service + PVC
- File: `k8s/qdrant/`
- `StatefulSet` with `qdrant/qdrant:latest`; `PersistentVolumeClaim` `10Gi`; mount at `/qdrant/storage`
- `Service` ClusterIP on port 6333
- **Depends on**: T5.1

### T7.2 — Write API Gateway Deployment + Service + HPA
- File: `k8s/api-gateway/`
- `Deployment`: `eclipse-temurin:21-jre-alpine` based image; liveness + readiness probes on `GET /api/v1/health` (`initialDelaySeconds: 10`, `periodSeconds: 15`, `failureThreshold: 3`); resource requests `cpu: 500m, memory: 512Mi`, limits `cpu: 2, memory: 1Gi`; env from `ConfigMap` + `Secret`
- `Service` ClusterIP on port 8000
- `HorizontalPodAutoscaler`: min 1, max 5, target CPU 70%
- **Depends on**: T7.1

### T7.3 — Write Chat_UI Deployment + Service
- File: `k8s/chat-ui/`
- `Deployment`: nginx-based image; liveness + readiness on `GET /` (`initialDelaySeconds: 5`, `periodSeconds: 10`, `failureThreshold: 3`)
- `Service` ClusterIP on port 80
- **Depends on**: T7.2

### T7.4 — Write Ingestion Job
- File: `k8s/ingestion/`
- `Job` with `restartPolicy: Never`; mounts `ConfigMap` for config; volume for documents
- **Depends on**: T7.1

### T7.5 — Write ConfigMaps and Secret template
- `ConfigMap` per service for non-sensitive env vars
- `k8s/secrets.yml.template`: `Secret` with placeholder values for all sensitive config; comment instructions to fill and apply separately
- **Depends on**: T7.2, T7.3, T7.4

---

## Task Dependency Summary

```
T1.1
├── T1.2 → T2.1 → T2.2 → T2.4 → T2.5 → T2.6
│              → T2.3 ┘         → T2.7 → T2.8
├── T1.3 → T3.1 → T3.2 → T3.3 → T3.6 → T3.8 → T3.11 → T3.12 → T3.18 → T3.19
│                      → T3.4 → T3.5 ┘        → T3.16 ┘
│                      → T3.3 → T3.7 → T3.8  ┘
│                             → T3.9 → T3.11 ┘
│                      → T3.10 → T3.11 ┘
│                      → T3.13
│                      → T3.14 → T3.15
│                      → T3.17
└── T1.4 → T4.1 → T4.5 → T4.6 → T4.7
         → T4.2 ┘
         → T4.3 ┘
         → T4.4 ┘

T2.8 + T3.19 + T4.7 → T5.1 → T5.2
                            → T5.3 → T6.1 → T6.2
                                          → T6.3
                            → T7.1 → T7.2 → T7.3
                                   → T7.4
                                   → T7.5
```
