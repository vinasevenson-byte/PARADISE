package com.paradise.monitor;

import com.paradise.monitor.engine.AlertEvaluator;
import com.paradise.monitor.engine.NotificationDispatcher;
import com.paradise.monitor.model.MonitorModels.*;
import com.paradise.monitor.store.MonitorStore;
import com.paradise.monitor.util.MiniJson;
import com.paradise.monitor.util.NetGuard;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpHandler;
import com.sun.net.httpserver.HttpServer;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.regex.Pattern;

/**
 * PARADISE Monitor Server (Java 21/25)
 * API REST + Motor de Alertas de Disco/RAM/CPU + Watchdog de VMs Offline + Notificador Discord/Telegram/Slack.
 */
public class ParadiseMonitorApp {
    static final int MAX_BODY_BYTES = 256 * 1024;
    static final String SIM_PREFIX = "sim-";
    private static final int MAX_ID_LENGTH = 64;
    private static final Set<Integer> ALLOWED_DB_PORTS = Set.of(5432, 5433, 3306, 1433, 1521, 27017, 6379);
    private static final Set<String> CHANNEL_TYPES = Set.of("discord", "telegram", "slack", "webhook");
    private static final Pattern CHANNEL_ID = Pattern.compile("^[A-Za-z0-9_-]{1,64}$");
    private static final Pattern HOST_PATTERN = Pattern.compile("^[a-zA-Z0-9._:-]+$");
    private static final String MASK_MARKER = "••••";
    private static final String DEFAULT_ALLOWED_ORIGINS = "http://localhost:5173,http://127.0.0.1:5173";

    private final MonitorStore store;
    private final AlertEvaluator evaluator;
    private final NotificationDispatcher dispatcher;
    private final String apiKey;
    private final byte[] apiKeyDigest;
    private final Set<String> allowedOrigins;
    private final boolean allowPrivatePing;

    /** Erro HTTP controlado: vira uma resposta JSON {"error": ...} com o status indicado. */
    static final class HttpError extends RuntimeException {
        final int status;

        HttpError(int status, String message) {
            super(message);
            this.status = status;
        }
    }

    @FunctionalInterface
    interface Route {
        void handle(HttpExchange ex) throws Exception;
    }

    public ParadiseMonitorApp(MonitorStore store, String apiKey) {
        this(store, apiKey, parseOrigins(DEFAULT_ALLOWED_ORIGINS), false);
    }

    public ParadiseMonitorApp(MonitorStore store, String apiKey, Set<String> allowedOrigins, boolean allowPrivatePing) {
        this.store = store;
        this.evaluator = new AlertEvaluator();
        this.dispatcher = new NotificationDispatcher();
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.apiKeyDigest = sha256(this.apiKey);
        this.allowedOrigins = Set.copyOf(allowedOrigins);
        this.allowPrivatePing = allowPrivatePing;
    }

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8085"));
        String apiKey = System.getenv().getOrDefault("PARADISE_API_KEY", "");
        String dataPath = System.getenv().getOrDefault("PARADISE_DATA_FILE", "data/monitor-state.json");
        String originsEnv = System.getenv("PARADISE_ALLOWED_ORIGINS");
        Set<String> origins = parseOrigins(originsEnv == null || originsEnv.isBlank() ? DEFAULT_ALLOWED_ORIGINS : originsEnv);
        boolean allowPrivatePing = "true".equalsIgnoreCase(System.getenv().getOrDefault("PARADISE_ALLOW_PRIVATE_PING", "false").trim());

        MonitorStore store = new MonitorStore(Path.of(dataPath));
        ParadiseMonitorApp app = new ParadiseMonitorApp(store, apiKey, origins, allowPrivatePing);
        app.start(port);
    }

    static Set<String> parseOrigins(String csv) {
        Set<String> out = new LinkedHashSet<>();
        if (csv == null) return out;
        for (String part : csv.split(",")) {
            String o = part.trim();
            while (o.endsWith("/")) o = o.substring(0, o.length() - 1);
            if (!o.isEmpty()) out.add(o);
        }
        return out;
    }

    public void start(int port) throws IOException {
        // Sem API key o servidor só escuta em loopback (seguro por padrão).
        String bindHost = apiKey.isBlank() ? "127.0.0.1" : "0.0.0.0";
        HttpServer server = HttpServer.create(new InetSocketAddress(bindHost, port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());

        server.createContext("/api/v1/health", wrap(this::handleHealth));
        server.createContext("/api/v1/dashboard", wrap(this::handleDashboard));
        server.createContext("/api/v1/heartbeat", wrap(this::handleHeartbeat));
        server.createContext("/api/v1/rules", wrap(this::handleRules));
        server.createContext("/api/v1/channels", wrap(this::handleChannels));
        server.createContext("/api/v1/alerts", wrap(this::handleAlerts));
        server.createContext("/api/v1/vms", wrap(this::handleVms));
        server.createContext("/api/v1/simulate-disk-full", wrap(this::handleSimulateDiskFull));
        server.createContext("/api/v1/db/ping", wrap(this::handleDbPing));

        // Watchdog em background: verifica a cada 30 segundos se alguma VM ficou offline
        ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "paradise-watchdog");
            t.setDaemon(true);
            return t;
        });
        watchdog.scheduleAtFixedRate(this::runOfflineCheck, 30, 30, TimeUnit.SECONDS);

        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            watchdog.shutdownNow();
            store.close();
            System.out.println("[PARADISE] Estado salvo. Encerrando.");
        }, "paradise-shutdown"));

        server.start();
        System.out.println("============================================================");
        System.out.println("  PARADISE Java Monitor Engine rodando em " + bindHost + ":" + port);
        System.out.println("  Health:    http://localhost:" + port + "/api/v1/health");
        System.out.println("  Dashboard: http://localhost:" + port + "/api/v1/dashboard");
        System.out.println("  API Key:   " + (apiKey.isBlank() ? "AUSENTE" : "ativa (X-Paradise-Key)"));
        System.out.println("  CORS:      " + String.join(", ", allowedOrigins));
        System.out.println("============================================================");
        if (apiKey.isBlank()) {
            System.out.println("[PARADISE] AVISO: PARADISE_API_KEY não definida — escutando apenas em 127.0.0.1."
                    + " Defina PARADISE_API_KEY para aceitar conexões externas (0.0.0.0).");
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Infra HTTP
    // ---------------------------------------------------------------------------------------------

    /** Garante que toda requisição recebe uma resposta, mesmo em caso de Throwable (ex.: StackOverflowError). */
    private HttpHandler wrap(Route route) {
        return ex -> {
            try {
                route.handle(ex);
            } catch (HttpError e) {
                respondSafely(ex, e.status, Map.of("error", e.getMessage()));
            } catch (IllegalArgumentException e) {
                respondSafely(ex, 400, Map.of("error", "Requisição inválida: " + String.valueOf(e.getMessage())));
            } catch (Throwable t) {
                System.err.println("[PARADISE] Erro interno em " + ex.getRequestMethod() + " "
                        + ex.getRequestURI().getPath() + ": " + t);
                respondSafely(ex, 500, Map.of("error", "Erro interno do servidor."));
            } finally {
                ex.close();
            }
        };
    }

    private void respondSafely(HttpExchange ex, int status, Map<String, Object> body) {
        if (ex.getResponseCode() != -1) return; // resposta já iniciada
        try {
            sendJson(ex, status, body);
        } catch (Throwable ignored) {
            // conexão encerrada ou erro de IO: nada mais a fazer
        }
    }

    private static void requireMethod(HttpExchange ex, String... allowed) {
        String m = ex.getRequestMethod().toUpperCase(Locale.ROOT);
        for (String a : allowed) {
            if (a.equals(m)) return;
        }
        throw new HttpError(405, "Método não suportado. Use " + String.join(" ou ", allowed) + ".");
    }

    private boolean checkAuth(HttpExchange ex) throws IOException {
        if (apiKey.isBlank()) return true;
        String provided = ex.getRequestHeaders().getFirst("X-Paradise-Key");
        if (provided == null) {
            String auth = ex.getRequestHeaders().getFirst("Authorization");
            if (auth != null && auth.startsWith("Bearer ")) {
                provided = auth.substring(7).trim();
            }
        }
        // Comparação em tempo constante (digests de tamanho fixo evitam vazar o tamanho da chave).
        if (provided == null || !MessageDigest.isEqual(apiKeyDigest, sha256(provided))) {
            sendJson(ex, 401, Map.of("error", "Chave X-Paradise-Key inválida ou ausente."));
            return false;
        }
        return true;
    }

    private static byte[] sha256(String s) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    private boolean handleCors(HttpExchange ex) throws IOException {
        ex.getResponseHeaders().add("Vary", "Origin");
        String origin = ex.getRequestHeaders().getFirst("Origin");
        if (origin != null && allowedOrigins.contains(origin)) {
            ex.getResponseHeaders().set("Access-Control-Allow-Origin", origin);
            ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
            ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Paradise-Key");
            ex.getResponseHeaders().set("Access-Control-Max-Age", "600");
        }
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) {
            ex.sendResponseHeaders(204, -1);
            ex.close();
            return true;
        }
        return false;
    }

    /** Lê o corpo com limite de {@value #MAX_BODY_BYTES} bytes (checa Content-Length e faz leitura limitada). */
    private String readBody(HttpExchange ex) throws IOException {
        String cl = ex.getRequestHeaders().getFirst("Content-Length");
        if (cl != null) {
            try {
                if (Long.parseLong(cl.trim()) > MAX_BODY_BYTES) {
                    throw new HttpError(413, "Corpo da requisição excede o limite de 256 KB.");
                }
            } catch (NumberFormatException e) {
                throw new HttpError(400, "Content-Length inválido.");
            }
        }
        try (InputStream is = ex.getRequestBody()) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int total = 0;
            int n;
            while ((n = is.read(buf)) != -1) {
                total += n;
                if (total > MAX_BODY_BYTES) {
                    throw new HttpError(413, "Corpo da requisição excede o limite de 256 KB.");
                }
                bos.write(buf, 0, n);
            }
            return bos.toString(StandardCharsets.UTF_8);
        }
    }

    private Map<String, Object> readJsonObject(HttpExchange ex) throws IOException {
        String body = readBody(ex);
        try {
            return MiniJson.parseObject(body);
        } catch (IllegalArgumentException e) {
            throw new HttpError(400, "JSON inválido: " + e.getMessage());
        }
    }

    private void sendJson(HttpExchange ex, int status, Object payload) throws IOException {
        byte[] bytes = MiniJson.stringify(payload).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.getResponseHeaders().set("X-Content-Type-Options", "nosniff");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }

    private static String pathSegment(HttpExchange ex, int index) {
        String[] parts = ex.getRequestURI().getPath().split("/");
        return parts.length > index ? parts[index] : "";
    }

    /** Normaliza IDs de VM com a mesma regra usada para derivar o ID a partir do nome. */
    static String sanitizeId(String raw) {
        if (raw == null) return "";
        String s = raw.toLowerCase(Locale.ROOT).replaceAll("[^a-z0-9-]+", "-");
        s = s.replaceAll("^-+", "").replaceAll("-+$", "");
        if (s.length() > MAX_ID_LENGTH) s = s.substring(0, MAX_ID_LENGTH).replaceAll("-+$", "");
        return s;
    }

    // ---------------------------------------------------------------------------------------------
    // Watchdog
    // ---------------------------------------------------------------------------------------------

    private void runOfflineCheck() {
        try {
            Instant now = Instant.now();
            AlertRules rules = store.getRules();
            for (VmSnapshot vm : store.getVmsSnapshot().values()) {
                try {
                    if (vm.id().startsWith(SIM_PREFIX)) continue; // VMs de simulação não geram alerta de offline
                    Optional<AlertEvent> opt = store.markOfflineIfStale(vm.id(), vm.lastSeenAt(),
                            current -> evaluator.evaluateOffline(current, rules, now));
                    if (opt.isPresent()) {
                        AlertEvent evt = opt.get();
                        System.out.println("[PARADISE-WATCHDOG] " + evt.message());
                        dispatcher.dispatchAll(evt, store.listChannels());
                    }
                } catch (Throwable t) {
                    System.err.println("[PARADISE-WATCHDOG] Erro ao verificar VM '" + vm.id() + "': " + t);
                }
            }
        } catch (Throwable t) {
            System.err.println("[PARADISE-WATCHDOG] Erro: " + t);
        }
    }

    // ---------------------------------------------------------------------------------------------
    // Rotas
    // ---------------------------------------------------------------------------------------------

    private void handleHealth(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "GET");
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", "ok");
        body.put("service", "paradise-java-monitor");
        body.put("javaVersion", System.getProperty("java.version"));
        body.put("timestamp", Instant.now().toString());
        sendJson(ex, 200, body);
    }

    private void handleDashboard(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "GET");
        if (!checkAuth(ex)) return;

        List<VmSnapshot> vms = store.listVms();
        List<AlertEvent> events = store.listEvents();
        List<NotificationChannel> channels = store.listChannels();
        long unackedAlerts = events.stream()
                .filter(e -> !e.acknowledged() && !"resolved".equals(e.severity()))
                .count();
        long criticalVms = vms.stream()
                .filter(v -> List.of("critical", "emergency", "offline").contains(v.status()))
                .count();

        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("totalVms", vms.size());
        summary.put("criticalVms", criticalVms);
        summary.put("unackedAlerts", unackedAlerts);
        summary.put("channelsEnabled", channels.stream().filter(NotificationChannel::enabled).count());

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("summary", summary);
        body.put("rules", store.getRules().toMap());
        body.put("vms", vms.stream().map(VmSnapshot::toMap).toList());
        body.put("alerts", events.stream().map(AlertEvent::toMap).toList());
        body.put("channels", channels.stream().map(c -> c.toMap(true)).toList());
        sendJson(ex, 200, body);
    }

    private void handleHeartbeat(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "POST");
        if (!checkAuth(ex)) return;

        Map<String, Object> m = readJsonObject(ex);
        String name = MonitorStore.limit(MiniJson.asString(m, "name", "vm-sem-nome"));
        if (name.isBlank()) name = "vm-sem-nome";
        String id = sanitizeId(MiniJson.asString(m, "id", name));
        if (id.isEmpty()) {
            throw new HttpError(400, "Payload inválido: 'id' (ou 'name') deve conter letras ou números.");
        }
        if (id.startsWith(SIM_PREFIX)) {
            id = "vm-" + id; // prefixo "sim-" é reservado para simulações
        }
        if (!store.canAcceptVm(id)) {
            throw new HttpError(429, "Limite de " + MonitorStore.MAX_VMS + " VMs monitoradas atingido.");
        }

        List<DiskPartition> disks = MonitorStore.parseDisks(m.get("disks"));
        List<TopConsumer> consumers = MonitorStore.parseConsumers(m.get("topConsumers"));
        double maxDisk = disks.stream().mapToDouble(DiskPartition::usedPercent).max().orElse(0.0);

        Instant now = Instant.now();
        VmSnapshot incoming = new VmSnapshot(
                id,
                name,
                MonitorStore.limit(MiniJson.asString(m, "provider", "gcp")),
                MonitorStore.limit(MiniJson.asString(m, "projectId", "")),
                MonitorStore.limit(MiniJson.asString(m, "zone", "")),
                MonitorStore.limit(MiniJson.asString(m, "ip", "")),
                MonitorStore.limit(MiniJson.asString(m, "os", "linux")),
                MiniJson.asDouble(m, "cpuPercent", 0),
                MiniJson.asDouble(m, "memoryTotalGb", 0),
                MiniJson.asDouble(m, "memoryUsedGb", 0),
                MiniJson.asDouble(m, "memoryPercent", 0),
                MiniJson.asLong(m, "uptimeSeconds", 0),
                disks,
                consumers,
                maxDisk,
                "healthy",
                now.toString()
        );

        AlertEvaluator.EvaluationResult eval = evaluator.evaluateHeartbeat(incoming, store.getRules(), now);
        VmSnapshot evaluated = withStatus(incoming, eval.vmStatus());

        if (!store.putVm(evaluated)) {
            evaluator.clearVmState(id);
            throw new HttpError(429, "Limite de " + MonitorStore.MAX_VMS + " VMs monitoradas atingido.");
        }
        if (!eval.newEvents().isEmpty()) {
            store.addEvents(eval.newEvents());
            List<NotificationChannel> chs = store.listChannels();
            for (AlertEvent evt : eval.newEvents()) {
                System.out.println("[PARADISE-ALERT] " + evt.severity().toUpperCase(Locale.ROOT) + ": " + evt.message());
                dispatcher.dispatchAll(evt, chs);
            }
        }

        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("ok", true);
        resp.put("vm", evaluated.toMap());
        resp.put("alertsTriggered", eval.newEvents().size());
        sendJson(ex, 200, resp);
    }

    private static VmSnapshot withStatus(VmSnapshot v, String status) {
        return new VmSnapshot(
                v.id(), v.name(), v.provider(), v.projectId(), v.zone(), v.ip(), v.os(), v.cpuPercent(),
                v.memoryTotalGb(), v.memoryUsedGb(), v.memoryPercent(), v.uptimeSeconds(), v.disks(),
                v.topConsumers(), v.maxDiskPercent(), status, v.lastSeenAt()
        );
    }

    private void handleRules(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "GET", "POST", "PUT");
        if (!checkAuth(ex)) return;

        if ("GET".equalsIgnoreCase(ex.getRequestMethod())) {
            sendJson(ex, 200, store.getRules().toMap());
            return;
        }
        Map<String, Object> m = readJsonObject(ex);
        AlertRules cur = store.getRules();
        AlertRules updated = new AlertRules(
                MiniJson.asDouble(m, "diskWarningPercent", cur.diskWarningPercent()),
                MiniJson.asDouble(m, "diskCriticalPercent", cur.diskCriticalPercent()),
                MiniJson.asDouble(m, "diskEmergencyPercent", cur.diskEmergencyPercent()),
                MiniJson.asDouble(m, "memoryCriticalPercent", cur.memoryCriticalPercent()),
                MiniJson.asDouble(m, "cpuCriticalPercent", cur.cpuCriticalPercent()),
                MiniJson.asInt(m, "offlineTimeoutMinutes", cur.offlineTimeoutMinutes()),
                MiniJson.asInt(m, "cooldownMinutes", cur.cooldownMinutes())
        );
        String err = updated.validationError();
        if (err != null) {
            throw new HttpError(400, err);
        }
        store.setRules(updated);
        sendJson(ex, 200, updated.toMap());
    }

    private void handleChannels(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "GET", "POST", "DELETE");
        if (!checkAuth(ex)) return;

        String path = ex.getRequestURI().getPath();
        String method = ex.getRequestMethod().toUpperCase(Locale.ROOT);

        // POST /api/v1/channels/{id}/test
        if ("POST".equals(method) && path.endsWith("/test")) {
            String channelId = pathSegment(ex, 4);
            Optional<NotificationChannel> opt = store.findChannel(channelId);
            if (opt.isEmpty()) {
                sendJson(ex, 404, Map.of("error", "Canal não encontrado"));
                return;
            }
            AlertEvent testEvt = new AlertEvent(
                    "evt-test", "test-vm", "VM-Teste-PARADISE", "disk", "/", "warning",
                    82.5, 75.0,
                    "Teste de alerta do PARADISE Monitor (Java Engine) — Disco em 82.5%!",
                    "Se você recebeu esta mensagem, seu canal de alerta está funcionando perfeitamente.",
                    true, Instant.now().toString(), Instant.now().toString()
            );
            try {
                String res = dispatcher.sendToChannel(testEvt, opt.get());
                sendJson(ex, 200, Map.of("ok", true, "response", res));
            } catch (Exception e) {
                String msg = e.getMessage() != null ? e.getMessage() : "Falha ao enviar (" + e.getClass().getSimpleName() + ")";
                sendJson(ex, 502, Map.of("ok", false, "error", msg));
            }
            return;
        }

        if ("GET".equals(method)) {
            sendJson(ex, 200, Map.of("channels", store.listChannels().stream().map(c -> c.toMap(true)).toList()));
            return;
        }

        if ("POST".equals(method)) {
            Map<String, Object> m = readJsonObject(ex);
            NotificationChannel ch = buildChannel(m);
            store.saveChannel(ch);
            sendJson(ex, 200, ch.toMap(true));
            return;
        }

        // DELETE /api/v1/channels/{id}
        String id = pathSegment(ex, 4);
        boolean ok = store.deleteChannel(id);
        sendJson(ex, ok ? 200 : 404, Map.of("deleted", ok));
    }

    /**
     * Cria ou atualiza um canal. Em atualização, campos omitidos mantêm o valor anterior e segredos
     * (webhookUrl / telegramBotToken) vazios ou mascarados ("••••") preservam o valor armazenado.
     */
    private NotificationChannel buildChannel(Map<String, Object> m) {
        String rawId = MiniJson.asString(m, "id", "").trim();
        String id;
        if (rawId.isEmpty()) {
            id = "ch-" + UUID.randomUUID().toString().substring(0, 8);
        } else if (CHANNEL_ID.matcher(rawId).matches()) {
            id = rawId;
        } else {
            throw new HttpError(400, "ID de canal inválido (use letras, números, '-' ou '_', até 64 caracteres).");
        }
        Optional<NotificationChannel> existing = store.findChannel(id);

        String name = m.containsKey("name")
                ? MonitorStore.limit(MiniJson.asString(m, "name", "").trim())
                : existing.map(NotificationChannel::name).orElse("Meu Canal");
        if (name.isBlank()) name = existing.map(NotificationChannel::name).orElse("Meu Canal");

        String type = m.containsKey("type")
                ? MiniJson.asString(m, "type", "").trim().toLowerCase(Locale.ROOT)
                : existing.map(NotificationChannel::type).orElse("discord");
        if (!CHANNEL_TYPES.contains(type)) {
            throw new HttpError(400, "Tipo de canal inválido. Use: discord, telegram, slack ou webhook.");
        }

        String webhookUrl = keepSecret(m, "webhookUrl", existing.map(NotificationChannel::webhookUrl).orElse(""));
        String botToken = keepSecret(m, "telegramBotToken", existing.map(NotificationChannel::telegramBotToken).orElse(""));
        String chatId = m.containsKey("telegramChatId")
                ? MiniJson.asString(m, "telegramChatId", "").trim()
                : existing.map(NotificationChannel::telegramChatId).orElse("");
        boolean enabled = m.containsKey("enabled")
                ? MiniJson.asBoolean(m, "enabled", true)
                : existing.map(NotificationChannel::enabled).orElse(true);
        String createdAt = existing.map(NotificationChannel::createdAt).orElse(Instant.now().toString());

        if ("telegram".equals(type)) {
            if (!NotificationDispatcher.isValidTelegramToken(botToken)) {
                throw new HttpError(400, "Token do bot Telegram inválido.");
            }
            if (!NotificationDispatcher.isValidTelegramChatId(chatId)) {
                throw new HttpError(400, "Chat ID do Telegram inválido.");
            }
        } else {
            try {
                NotificationDispatcher.validateWebhookUrl(webhookUrl);
            } catch (IllegalArgumentException e) {
                throw new HttpError(400, e.getMessage());
            }
        }

        return new NotificationChannel(id, name, type, webhookUrl, botToken, chatId, enabled, createdAt);
    }

    private static String keepSecret(Map<String, Object> m, String key, String previous) {
        if (!m.containsKey(key) || m.get(key) == null) return previous;
        String incoming = MiniJson.asString(m, key, "").trim();
        if (incoming.isEmpty() || incoming.contains(MASK_MARKER)) return previous;
        if (incoming.length() > 2048) {
            throw new HttpError(400, "Campo '" + key + "' longo demais.");
        }
        return incoming;
    }

    private void handleAlerts(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "GET", "POST");
        if (!checkAuth(ex)) return;

        if ("POST".equalsIgnoreCase(ex.getRequestMethod())) {
            if (!ex.getRequestURI().getPath().endsWith("/ack")) {
                throw new HttpError(404, "Rota não encontrada.");
            }
            String eventId = pathSegment(ex, 4);
            boolean ok = store.acknowledgeEvent(eventId);
            sendJson(ex, ok ? 200 : 404, Map.of("acknowledged", ok));
            return;
        }
        sendJson(ex, 200, Map.of("alerts", store.listEvents().stream().map(AlertEvent::toMap).toList()));
    }

    private void handleVms(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "GET", "DELETE");
        if (!checkAuth(ex)) return;

        if ("DELETE".equalsIgnoreCase(ex.getRequestMethod())) {
            String vmId = pathSegment(ex, 4);
            evaluator.clearVmState(vmId);
            boolean ok = store.deleteVm(vmId);
            sendJson(ex, ok ? 200 : 404, Map.of("deleted", ok));
            return;
        }
        sendJson(ex, 200, Map.of("vms", store.listVms().stream().map(VmSnapshot::toMap).toList()));
    }

    private void handleSimulateDiskFull(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "POST");
        if (!checkAuth(ex)) return;

        String query = ex.getRequestURI().getRawQuery();
        boolean notify = query != null && Arrays.asList(query.split("&")).contains("notify=true");

        Instant now = Instant.now();
        VmSnapshot sim = new VmSnapshot(
                SIM_PREFIX + "gcp-vm-prod-01",
                "gcp-vm-prod-01 (Simulação)",
                "gcp",
                "meu-projeto-gcp",
                "southamerica-east1-b",
                "34.95.120.42",
                "Ubuntu 24.04 LTS",
                42.3,
                8.0,
                5.4,
                67.5,
                864000,
                List.of(
                        new DiskPartition("/", "/dev/sda1", 30.0, 28.2, 1.8, 94.0),
                        new DiskPartition("/mnt/data", "/dev/sdb1", 100.0, 58.0, 42.0, 58.0)
                ),
                List.of(
                        new TopConsumer("/var/lib/docker/overlay2", 14200),
                        new TopConsumer("/var/log/journal", 6400),
                        new TopConsumer("/tmp", 2100)
                ),
                94.0,
                "healthy",
                now.toString()
        );
        if (!store.canAcceptVm(sim.id())) {
            throw new HttpError(429, "Limite de " + MonitorStore.MAX_VMS + " VMs monitoradas atingido.");
        }
        AlertEvaluator.EvaluationResult eval = evaluator.evaluateHeartbeat(sim, store.getRules(), now);
        VmSnapshot evaluated = withStatus(sim, eval.vmStatus());
        store.putVm(evaluated);
        if (!eval.newEvents().isEmpty()) {
            store.addEvents(eval.newEvents());
            if (notify) {
                List<NotificationChannel> chs = store.listChannels();
                for (AlertEvent evt : eval.newEvents()) {
                    dispatcher.dispatchAll(evt, chs);
                }
            }
        }
        sendJson(ex, 200, Map.of("ok", true, "vm", evaluated.toMap(),
                "alertsTriggered", eval.newEvents().size(), "notified", notify));
    }

    /**
     * Testa conectividade TCP real para um servidor SQL / PostgreSQL (host:port) e mede latência em ms.
     * Bloqueia destinos internos/privados (anti-SSRF) a menos que PARADISE_ALLOW_PRIVATE_PING=true,
     * e só aceita portas padrão de bancos de dados.
     */
    private void handleDbPing(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        requireMethod(ex, "POST");
        if (!checkAuth(ex)) return;

        Map<String, Object> m = readJsonObject(ex);
        String host = MiniJson.asString(m, "host", "").trim();
        int port = MiniJson.asInt(m, "port", 5432);

        if (host.isBlank() || host.length() > 255 || !HOST_PATTERN.matcher(host).matches()) {
            sendJson(ex, 400, Map.of("reachable", false, "error", "Host inválido."));
            return;
        }
        if (!ALLOWED_DB_PORTS.contains(port)) {
            sendJson(ex, 400, Map.of("reachable", false,
                    "error", "Porta não permitida. Use uma porta padrão de banco: 5432, 5433, 3306, 1433, 1521, 27017 ou 6379."));
            return;
        }

        long start = System.nanoTime();
        InetAddress[] addrs;
        try {
            addrs = NetGuard.resolve(host, 3000);
        } catch (UnknownHostException e) {
            sendJson(ex, 200, pingResult(false, host, port, start, "Host não encontrado (DNS) ou timeout na resolução."));
            return;
        }
        if (addrs.length == 0) {
            sendJson(ex, 200, pingResult(false, host, port, start, "Host não encontrado (DNS)."));
            return;
        }
        if (!allowPrivatePing) {
            for (InetAddress a : addrs) {
                if (NetGuard.isBlockedAddress(a)) {
                    sendJson(ex, 403, Map.of("reachable", false,
                            "error", "Destino interno/privado bloqueado. Defina PARADISE_ALLOW_PRIVATE_PING=true para permitir."));
                    return;
                }
            }
        }

        // Conecta no IP já validado (evita DNS rebinding entre a checagem e a conexão).
        try (Socket socket = new Socket()) {
            socket.connect(new InetSocketAddress(addrs[0], port), 3000);
            sendJson(ex, 200, pingResult(true, host, port, start, null));
        } catch (IOException connErr) {
            String msg = connErr.getMessage() != null ? connErr.getMessage() : "Conexão recusada ou timeout";
            sendJson(ex, 200, pingResult(false, host, port, start, msg));
        }
    }

    private static Map<String, Object> pingResult(boolean reachable, String host, int port, long startNanos, String error) {
        long latencyMs = Math.max(1, (System.nanoTime() - startNanos) / 1_000_000L);
        Map<String, Object> resp = new LinkedHashMap<>();
        resp.put("reachable", reachable);
        resp.put("host", host);
        resp.put("port", port);
        resp.put("latencyMs", latencyMs);
        if (error != null) resp.put("error", error);
        resp.put("checkedAt", Instant.now().toString());
        return resp;
    }
}
