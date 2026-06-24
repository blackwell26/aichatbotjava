# Design Document — AI Customer Service Chatbot

## Overview

This document describes the technical design for an AI-powered customer service chatbot. The system consists of an Angular frontend, a Java 21 / Spring Boot 3 backend API gateway, a Python-based ingestion pipeline, a Qdrant vector database, and a locally-hosted Ollama LLM server. All services are containerised with Docker and deployable to Kubernetes.

---

## Architecture Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                        Browser                              │
│                   Angular Chat_UI :4200                     │
└─────────────────────┬───────────────────────────────────────┘
                      │ HTTP/REST
┌─────────────────────▼───────────────────────────────────────┐
│             API Gateway (Spring Boot 3) :8000               │
│  ┌──────────────────────────────────────────────────────┐   │
│  │  ChatController  │  SessionService  │  RateLimiter   │   │
│  │  RagPipeline     │  OllamaClient    │  Metrics       │   │
│  └──────────────────────────────────────────────────────┘   │
└───────┬─────────────────────┬────────────────────────────────┘
        │ HTTP / gRPC          │ HTTP
┌───────▼──────┐   ┌──────────▼──────────┐
│  Qdrant      │   │  Ollama Server      │
│  Vector DB   │   │  192.168.1.88:11434 │
│  :6333/:6334 │   │  llama3.2           │
└──────────────┘   └─────────────────────┘
```

---

## 1. Frontend — Angular Chat UI

### Technology Stack

| Layer | Choice |
|---|---|
| Framework | Angular 17+ (standalone components) |
| HTTP | Angular `HttpClient` |
| Markdown rendering | `ngx-markdown` |
| Styling | Angular Material + custom CSS |
| Build | Angular CLI; Nginx for production serving |

### Component Structure

```
src/app/
├── app.component.ts
├── chat/
│   ├── chat.component.ts       # chat window (message list + input)
│   ├── message.component.ts    # single message bubble
│   └── chat.service.ts         # HTTP calls to API Gateway
└── shared/
    └── models.ts               # ChatMessage, ChatRequest, ChatResponse
```

### Key Design Decisions

- `ChatComponent` holds the session ID (`sessionStorage`) and `messages: ChatMessage[]`.
- On send, the message is appended immediately, the input is disabled, and a loading placeholder is pushed; on response, the placeholder is replaced.
- Markdown rendered via `ngx-markdown` on assistant messages only.
- 2,000-char limit enforced by character counter (Requirement 11.4); send disabled when exceeded or a request is pending.
- "New Conversation" clears `messages` and removes session ID from `sessionStorage`.
- Enter triggers send unless Shift is held.

### Data Models (`shared/models.ts`)

```typescript
interface ChatMessage { role: 'user' | 'assistant'; content: string; }
interface ChatRequest  { sessionId?: string; message: string; history: ChatMessage[]; }
interface ChatResponse { sessionId: string; reply: string; retrievalSkipped?: boolean; historyUnavailable?: boolean; }
```

### Angular Environment Configuration

```typescript
// environment.ts
export const environment = { apiBase: 'http://localhost:8000/api/v1' };
```

### Docker

```dockerfile
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build --omit=dev

FROM nginx:alpine
COPY --from=build /app/dist/chat-ui/browser /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
EXPOSE 80
```

`nginx.conf` proxies `/api` to the API Gateway and serves `index.html` for all client-side routes.

---

## 2. Backend — API Gateway (Spring Boot 3)

### Technology Stack

| Layer | Choice | Rationale |
|---|---|---|
| Language | Java 21 | LTS; virtual threads (Project Loom) available via Spring Boot 3.2+ |
| Framework | Spring Boot 3.3 | Auto-configuration, production-ready actuator, native image support |
| Build tool | Gradle 8 (Kotlin DSL) | `build.gradle.kts`; reproducible builds, rich plugin ecosystem |
| Web layer | Spring MVC (servlet stack) + virtual threads | Simpler model than WebFlux; virtual threads provide equivalent I/O concurrency |
| HTTP client | Spring `RestClient` (synchronous, Java 21) | Replaces `WebClient` on the servlet stack; cleaner API for blocking I/O on virtual threads |
| Session store | Spring Cache + Caffeine | In-process, TTL-based; no external dependency for session state |
| Security | Spring Security 6 | CORS, body-size filter, method-level guards |
| Rate limiting | Bucket4j + Spring Boot Bucket4j starter | Per-IP token-bucket; integrates as a `Filter` |
| Validation | Jakarta Bean Validation 3 (Hibernate Validator) | Declarative `@Valid` on controller inputs |
| Metrics | Micrometer + `micrometer-registry-prometheus` | Prometheus-compatible `/actuator/prometheus` endpoint |
| Tracing | Micrometer Tracing + Brave / Zipkin reporter | Distributed trace IDs propagated in logs |
| Logging | Logback + `logstash-logback-encoder` | Structured JSON to stdout; MDC for `sessionId`, `traceId` |
| Vector DB client | `io.qdrant:qdrant-client` (official Java gRPC client) | Type-safe gRPC calls; supports both HTTP and gRPC transport |
| Configuration | `@ConfigurationProperties` + `application.yml` | Strongly typed, IDE-friendly; all values env-overrideable |
| Testing | JUnit 5, Mockito, Spring Boot Test, Testcontainers | Unit + integration tests; Qdrant and Ollama via Testcontainers |

### Gradle Dependencies (`build.gradle.kts` — key entries)

```kotlin
dependencies {
    implementation("org.springframework.boot:spring-boot-starter-web")
    implementation("org.springframework.boot:spring-boot-starter-security")
    implementation("org.springframework.boot:spring-boot-starter-cache")
    implementation("org.springframework.boot:spring-boot-starter-validation")
    implementation("org.springframework.boot:spring-boot-starter-actuator")
    implementation("io.micrometer:micrometer-registry-prometheus")
    implementation("io.micrometer:micrometer-tracing-bridge-brave")
    implementation("com.github.ben-manes.caffeine:caffeine")
    implementation("com.bucket4j:bucket4j-core:8.10.1")
    implementation("com.bucket4j:bucket4j-spring-boot-starter:0.12.6")
    implementation("io.qdrant:qdrant-client:1.9.1")
    implementation("net.logstash.logback:logstash-logback-encoder:7.4")
    testImplementation("org.springframework.boot:spring-boot-starter-test")
    testImplementation("org.testcontainers:junit-jupiter")
}

// Enable virtual threads (Spring Boot 3.2+)
tasks.withType<JavaExec> {
    jvmArgs("-Dspring.threads.virtual.enabled=true")
}
```

### Module Structure

```
src/main/java/com/company/chatbot/
├── controller/
│   ├── ChatController.java          # POST /api/v1/chat
│   └── HealthController.java        # GET  /api/v1/health
├── service/
│   ├── ChatService.java             # orchestrates RAG + LLM call
│   ├── SessionService.java          # Caffeine cache CRUD
│   ├── OllamaClient.java            # RestClient → Ollama REST API
│   ├── EmbeddingService.java        # RestClient → Ollama /api/embeddings
│   └── RagPipeline.java             # retrieval + prompt assembly
├── repository/
│   └── VectorRepository.java        # Qdrant gRPC queries via qdrant-client
├── security/
│   ├── PromptSanitiser.java         # regex-based injection detection
│   └── RateLimitFilter.java         # Bucket4j per-IP servlet Filter
├── config/
│   ├── AppProperties.java           # @ConfigurationProperties("app")
│   ├── RestClientConfig.java        # RestClient beans
│   ├── CacheConfig.java             # Caffeine CacheManager bean
│   ├── SecurityConfig.java          # CORS, body size, filter chain
│   ├── QdrantConfig.java            # QdrantClient bean
│   └── MetricsConfig.java           # custom Micrometer meters
├── model/
│   ├── ChatRequest.java             # Jakarta validation annotations
│   ├── ChatResponse.java
│   ├── Turn.java
│   └── RagContext.java
└── exception/
    ├── GlobalExceptionHandler.java  # @RestControllerAdvice → RFC 7807 ProblemDetail
    ├── PromptInjectionException.java
    └── UpstreamUnavailableException.java
```

### API Endpoints

| Method | Path | Description |
|---|---|---|
| POST | `/api/v1/chat` | Submit a chat message |
| GET | `/api/v1/health` | Dependency health check |
| GET | `/actuator/prometheus` | Prometheus metrics scrape endpoint |
| GET | `/actuator/health` | Spring Boot Actuator liveness/readiness |

#### `POST /api/v1/chat` — Request / Response

```json
// Request
{
  "sessionId": "uuid-v4-or-null",
  "message": "string (max 10,000 chars)",
  "history": [{ "role": "user|assistant", "content": "string" }]
}

// 200 OK
{
  "sessionId": "uuid-v4",
  "reply": "string",
  "retrievalSkipped": false,
  "historyUnavailable": false
}
```

#### `GET /api/v1/health` — Response

```json
{
  "status": "UP|DOWN",
  "dependencies": {
    "ollama":   { "status": "UP|DOWN" },
    "vectorDb": { "status": "UP|DOWN" }
  }
}
```

### Configuration (`application.yml`)

All values are overrideable via environment variables.

```yaml
spring:
  threads:
    virtual:
      enabled: true          # Project Loom virtual threads
  cache:
    type: caffeine
  mvc:
    servlet:
      max-http-request-header-size: 8KB

management:
  endpoints:
    web:
      exposure:
        include: health,prometheus,info
  endpoint:
    health:
      probes:
        enabled: true        # /actuator/health/liveness, /readiness

app:
  ollama:
    host: ${OLLAMA_HOST:192.168.1.88}
    port: ${OLLAMA_PORT:11434}
    model: ${OLLAMA_MODEL:llama3.2}
    timeout-seconds: ${OLLAMA_TIMEOUT:30}
    max-history-turns: ${OLLAMA_MAX_TURNS:10}
  vector-db:
    url: ${VECTOR_DB_URL:http://qdrant:6333}
    grpc-port: ${VECTOR_DB_GRPC_PORT:6334}
    collection: ${VECTOR_DB_COLLECTION:knowledge_base}
  rag:
    top-k: ${RAG_TOP_K:5}
    similarity-threshold: ${RAG_SIMILARITY_THRESHOLD:0.5}
  session:
    max-turns: ${SESSION_MAX_TURNS:20}
    idle-timeout-minutes: ${SESSION_IDLE_TIMEOUT:30}
  security:
    cors-origin: ${CORS_ORIGIN:http://localhost:4200}
    max-body-bytes: ${MAX_BODY_BYTES:32768}
    rate-limit-per-minute: ${RATE_LIMIT_RPM:60}
```

### Request Processing Flow

```
POST /api/v1/chat  (virtual thread)
  │
  ├─ 1. @Valid ChatRequest               → 400 on constraint violation
  ├─ 2. PromptSanitiser.sanitise()       → 400 on injection detected
  ├─ 3. SessionService.getOrCreate()     → Session (Caffeine)
  ├─ 4. EmbeddingService.embed()         → float[] via RestClient → Ollama
  ├─ 5. VectorRepository.search()        → List<Chunk> via Qdrant gRPC
  ├─ 6. RagPipeline.buildPrompt()        → String prompt
  ├─ 7. OllamaClient.generate()          → String reply (timeout → 504)
  ├─ 8. SessionService.appendTurn()
  └─ 9. return ChatResponse
```

### Key Component Design

#### `AppProperties.java` — Typed Configuration

```java
@ConfigurationProperties("app")
public record AppProperties(
    OllamaProperties ollama,
    VectorDbProperties vectorDb,
    RagProperties rag,
    SessionProperties session,
    SecurityProperties security
) {}
```

Each nested record mirrors the YAML structure and is validated with `@Validated` + Jakarta constraints on the main class.

#### `ChatController.java`

```java
@RestController
@RequestMapping("/api/v1")
@Validated
public class ChatController {

    @PostMapping("/chat")
    public ResponseEntity<ChatResponse> chat(@Valid @RequestBody ChatRequest req) {
        return ResponseEntity.ok(chatService.handle(req));
    }
}
```

#### `SessionService.java` — Caffeine-backed sessions

```java
@Service
public class SessionService {
    // CacheManager injected; cache named "sessions"
    // getOrCreate(String id)  → Session
    // appendTurn(Session, String userMsg, String reply)  → caps at maxTurns
}
```

`CacheConfig` configures the Caffeine spec:
```java
Caffeine.newBuilder()
    .expireAfterWrite(props.session().idleTimeoutMinutes(), MINUTES)
    .maximumSize(10_000)
    .recordStats()
```

#### `OllamaClient.java` — RestClient (blocking, virtual thread)

```java
@Component
public class OllamaClient {
    private final RestClient restClient;  // injected from RestClientConfig

    public String generate(String prompt) {
        return restClient.post()
            .uri("/api/generate")
            .body(Map.of("model", model, "prompt", prompt, "stream", false))
            .retrieve()
            .body(OllamaResponse.class)
            .response();
    }
}
```

`RestClientConfig` sets `connectTimeout`, `readTimeout` (from `OLLAMA_TIMEOUT`), and a base URL pointing to the Ollama host.

#### `VectorRepository.java` — Qdrant Java gRPC client

```java
@Repository
public class VectorRepository {
    private final QdrantClient qdrant;   // io.qdrant:qdrant-client bean

    public List<Chunk> search(float[] vector, int topK, float threshold) {
        var request = SearchPoints.newBuilder()
            .setCollectionName(collection)
            .addAllVector(toFloatList(vector))
            .setLimit(topK)
            .setScoreThreshold(threshold)
            .setWithPayload(WithPayloadSelector.newBuilder().setEnable(true))
            .build();
        return qdrant.searchAsync(request).get()
            .stream().map(this::toChunk).toList();
    }
}
```

`QdrantConfig` creates the `QdrantClient` bean using the host/gRPC-port from `AppProperties`.

#### `GlobalExceptionHandler.java` — RFC 7807 Problem Details

```java
@RestControllerAdvice
public class GlobalExceptionHandler {

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ProblemDetail handleValidation(MethodArgumentNotValidException ex) { ... } // 400

    @ExceptionHandler(PromptInjectionException.class)
    ProblemDetail handleInjection(PromptInjectionException ex) { ... }         // 400

    @ExceptionHandler(UpstreamUnavailableException.class)
    ProblemDetail handleUpstream(UpstreamUnavailableException ex) { ... }      // 503

    @ExceptionHandler(TimeoutException.class)
    ProblemDetail handleTimeout(TimeoutException ex) { ... }                   // 504
}
```

Spring Boot 3's built-in `ProblemDetail` (RFC 7807) is used directly — no extra library needed.

#### `SecurityConfig.java`

```java
@Configuration
@EnableWebSecurity
public class SecurityConfig {

    @Bean
    SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        return http
            .csrf(AbstractHttpConfigurer::disable)
            .cors(cors -> cors.configurationSource(corsSource()))
            .authorizeHttpRequests(auth -> auth.anyRequest().permitAll())
            .addFilterBefore(rateLimitFilter, UsernamePasswordAuthenticationFilter.class)
            .build();
    }
}
```

Body-size enforcement is handled by a `CommonsRequestLoggingFilter`-style `OncePerRequestFilter` that checks `Content-Length` and rejects requests exceeding `MAX_BODY_BYTES` with HTTP 413.

### RAG Pipeline

Retrieved chunks are formatted as a numbered context block:

```
[1] Source: faq.pdf (chunk 3)
<chunk text>
[2] Source: policy.md (chunk 7)
<chunk text>
```

Prompt assembly order: `[system prompt] → [RAG context block] → [history turns] → [user message]`.

If embedding fails or no chunk scores above `similarity-threshold`, the pipeline proceeds without context and sets `retrievalSkipped: true` in the response.

History trimming: oldest turns removed one at a time when estimated token count (`charCount / 4`) would exceed the model's context window.

### Prompt Injection Sanitisation

`PromptSanitiser` applies a configurable `List<Pattern>` (loaded from `application.yml`) against the raw user message. Matched segments are stripped; if any pattern still matches after stripping, throws `PromptInjectionException` → HTTP 400.

### Metrics (Micrometer + Prometheus)

| Metric | Type | Tags |
|---|---|---|
| `chatbot.requests` | Counter | `status` (HTTP code) |
| `chatbot.request.duration` | Timer | `endpoint` |
| `chatbot.active.sessions` | Gauge | — |
| `chatbot.rag.retrieval.duration` | Timer | — |
| `chatbot.ollama.call.duration` | Timer | `outcome` (success/timeout/error) |

All metrics exposed at `/actuator/prometheus` via `micrometer-registry-prometheus`. Caffeine cache stats are auto-exported by `spring-boot-starter-cache`.

### Logging

Logback uses `LogstashEncoder` to emit structured JSON to stdout. MDC fields populated per request:

```json
{ "timestamp": "...", "level": "INFO", "traceId": "...", "sessionId": "...", "durationMs": 123, "status": 200 }
```

Message content is never logged. `traceId` is injected automatically by Micrometer Tracing via MDC.

### Virtual Threads

`spring.threads.virtual.enabled=true` (Spring Boot 3.2+) replaces the default Tomcat thread pool with virtual threads, giving reactive-level I/O concurrency on the servlet stack without `WebFlux` complexity. `RestClient` and Qdrant gRPC calls block the virtual thread, not a platform thread.

### Testing Strategy

| Test type | Tools | Scope |
|---|---|---|
| Unit | JUnit 5 + Mockito | `ChatService`, `RagPipeline`, `PromptSanitiser`, `SessionService` |
| Integration (slice) | `@WebMvcTest` + MockMvc | `ChatController`, `GlobalExceptionHandler` |
| Integration (full) | `@SpringBootTest` + Testcontainers | Qdrant container, WireMock for Ollama |
| Contract | WireMock stubs | Ollama API response shapes |

### Docker

```dockerfile
FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY build/libs/chatbot-api.jar app.jar
EXPOSE 8000
ENTRYPOINT ["java", "-Dspring.threads.virtual.enabled=true", "-jar", "app.jar"]
```

---

## 3. Ingestion Pipeline

### Technology Stack

| Layer | Choice |
|---|---|
| Language | Python 3.11 |
| PDF parsing | `pypdf` |
| Markdown/text | built-in |
| Embedding | `ollama` Python client (same Ollama server) |
| Vector DB client | `qdrant-client` |
| CLI | `click` |

### CLI Usage

```bash
docker run --rm \
  -v /host/docs:/documents \
  -e OLLAMA_HOST=192.168.1.88 \
  -e VECTOR_DB_URL=http://qdrant:6333 \
  ingestion-pipeline:latest /documents
```

### Processing Flow

1. Walk directory recursively; skip unsupported formats (log warning).
2. Parse each document → chunk (default 512 tokens, 50-token overlap).
3. For each chunk: call Ollama `/api/embeddings` → store in Qdrant with metadata `{source, chunk_index, text}`.
4. If a document with the same source path already exists, delete its chunks before re-ingesting.
5. On Vector DB network failure → log error, mark file failed, halt.
6. On completion → print summary report to stdout.

---

## 4. Vector Database — Qdrant

- **Image**: `qdrant/qdrant:latest`
- **Ports**: `6333` (HTTP/REST), `6334` (gRPC)
- **Persistence**: named Docker volume at `/qdrant/storage`
- **Collection schema**: vectors of dimension matching the embedding model output, cosine distance metric.
- **Point payload fields**: `source` (string), `chunk_index` (int), `text` (string), `category` (string, optional).
- Health: `GET http://qdrant:6333/healthz`
- Metrics: `GET http://qdrant:6333/metrics`

---

## 5. Docker Compose

**File**: `docker/docker-compose.yml`

```
services:
  chat-ui          → port 4200:80
  api-gateway      → port 8000:8000
  qdrant           → port 6333:6333 / 6334:6334, named volume
  ingestion        → profile: ingestion, mounts /documents
  prometheus       → (monitoring compose)
  grafana          → (monitoring compose)
  loki             → (monitoring compose)

networks:
  chatbot-net (bridge)
```

- All secrets supplied via `.env` (excluded from VCS via `.gitignore`).
- Inter-service communication uses Docker service names as hostnames.

**File**: `monitoring/docker-compose.monitoring.yml` — extends main compose with Prometheus, Grafana, Loki.

---

## 6. Kubernetes Manifests (`k8s/`)

| Resource | Kind | Notes |
|---|---|---|
| `chat-ui` | Deployment + Service | liveness/readiness probes on `/` |
| `api-gateway` | Deployment + Service + HPA | probes on `/actuator/health/liveness` and `/actuator/health/readiness`; HPA 1–5 replicas at 70% CPU |
| `qdrant` | StatefulSet + Service + PVC | 10Gi PVC |
| `ingestion` | Job | runs once; mounts ConfigMap |
| `secrets` | Secret (template) | placeholder values only |
| `configmaps` | ConfigMap per service | non-sensitive env vars |

API Gateway resource requests:

```yaml
resources:
  requests:
    cpu: "500m"
    memory: "512Mi"
  limits:
    cpu: "2"
    memory: "1Gi"
```

---

## 7. Monitoring (`monitoring/`)

| File | Purpose |
|---|---|
| `prometheus.yml` | Scrapes `/actuator/prometheus` (:8000) and Qdrant `:6333/metrics` every 15s |
| `alert_rules.yml` | `HighErrorRate` (5xx > 5% over 5m) and `HighLatency` (p95 > 10s over 5m) |
| `grafana/provisioning/` | Datasource + dashboard provisioning |
| `grafana/dashboards/chatbot.json` | Request rate, error rate, p50/p95/p99 latency, active sessions, RAG retrieval latency, Caffeine hit rate |
| `docker-compose.monitoring.yml` | Prometheus + Grafana + Loki services |

---

## 8. Directory Layout

```
/
├── chat-ui/                    # Angular application
│   ├── src/
│   ├── nginx.conf
│   └── Dockerfile
├── api-gateway/                # Spring Boot 3 application
│   ├── src/
│   ├── build.gradle.kts
│   ├── gradle/
│   └── Dockerfile
├── ingestion/                  # Python ingestion pipeline
│   ├── main.py
│   ├── requirements.txt
│   └── Dockerfile
├── docker/
│   ├── docker-compose.yml
│   └── .env.example
├── k8s/
│   ├── chat-ui/
│   ├── api-gateway/
│   ├── qdrant/
│   ├── ingestion/
│   └── secrets.yml.template
├── monitoring/
│   ├── prometheus.yml
│   ├── alert_rules.yml
│   ├── docker-compose.monitoring.yml
│   └── grafana/
│       └── provisioning/
└── specs/
    ├── requirements.md
    └── design.md
```

---

## 9. Cross-Cutting Concerns

### Error Mapping

| Condition | HTTP Status |
|---|---|
| Bean Validation failure, message > 10k chars, history > 100 entries | 400 |
| Prompt injection detected | 400 |
| Request body > 32 KB | 413 |
| Rate limit exceeded | 429 |
| Request timeout (> 30s) | 504 |
| Ollama unreachable | 503 |
| Qdrant unreachable | 503 |

All error responses use Spring Boot 3's native RFC 7807 `ProblemDetail` format.

### Environment Variables Reference (API Gateway)

| Variable | Default |
|---|---|
| `OLLAMA_HOST` | `192.168.1.88` |
| `OLLAMA_PORT` | `11434` |
| `OLLAMA_MODEL` | `llama3.2` |
| `OLLAMA_TIMEOUT` | `30` |
| `OLLAMA_MAX_TURNS` | `10` |
| `VECTOR_DB_URL` | `http://qdrant:6333` |
| `VECTOR_DB_GRPC_PORT` | `6334` |
| `VECTOR_DB_COLLECTION` | `knowledge_base` |
| `RAG_TOP_K` | `5` |
| `RAG_SIMILARITY_THRESHOLD` | `0.5` |
| `SESSION_MAX_TURNS` | `20` |
| `SESSION_IDLE_TIMEOUT` | `30` |
| `CORS_ORIGIN` | `http://localhost:4200` |
| `MAX_BODY_BYTES` | `32768` |
| `RATE_LIMIT_RPM` | `60` |
| `TLS_CERT_PATH` | _(unset)_ |
| `TLS_KEY_PATH` | _(unset)_ |
