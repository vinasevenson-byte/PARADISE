package com.paradise.monitor;

import com.paradise.monitor.engine.AlertEvaluator;
import com.paradise.monitor.engine.NotificationDispatcher;
import com.paradise.monitor.model.MonitorModels.*;
import com.paradise.monitor.store.MonitorStore;
import com.paradise.monitor.util.MiniJson;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * PARADISE Monitor Server (Java 21/25)
 * API REST + Motor de Alertas de Disco/RAM/CPU + Watchdog de VMs Offline + Notificador Discord/Telegram/Slack.
 */
public class ParadiseMonitorApp {
    private final MonitorStore store;
    private final AlertEvaluator evaluator;
    private final NotificationDispatcher dispatcher;
    private final String apiKey;

    public ParadiseMonitorApp(MonitorStore store, String apiKey) {
        this.store = store;
        this.evaluator = new AlertEvaluator();
        this.dispatcher = new NotificationDispatcher();
        this.apiKey = apiKey == null ? "" : apiKey.trim();
    }

    public static void main(String[] args) throws IOException {
        int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8085"));
        String apiKey = System.getenv().getOrDefault("PARADISE_API_KEY", "");
        String dataPath = System.getenv().getOrDefault("PARADISE_DATA_FILE", "data/monitor-state.json");

        MonitorStore store = new MonitorStore(Path.of(dataPath));
        ParadiseMonitorApp app = new ParadiseMonitorApp(store, apiKey);
        app.start(port);
    }

    public void start(int port) throws IOException {
        HttpServer server = HttpServer.create(new InetSocketAddress(port), 0);
        server.setExecutor(Executors.newVirtualThreadPerTaskExecutor());

        server.createContext("/api/v1/health", this::handleHealth);
        server.createContext("/api/v1/dashboard", this::handleDashboard);
        server.createContext("/api/v1/heartbeat", this::handleHeartbeat);
        server.createContext("/api/v1/rules", this::handleRules);
        server.createContext("/api/v1/channels", this::handleChannels);
        server.createContext("/api/v1/alerts", this::handleAlerts);
        server.createContext("/api/v1/vms", this::handleVms);
        server.createContext("/api/v1/simulate-disk-full", this::handleSimulateDiskFull);
        server.createContext("/api/v1/db/ping", this::handleDbPing);

        // Watchdog em background: verifica a cada 30 segundos se alguma VM ficou offline
        ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor();
        watchdog.scheduleAtFixedRate(this::runOfflineCheck, 30, 30, TimeUnit.SECONDS);

        server.start();
        System.out.println("============================================================");
        System.out.println("  PARADISE Java Monitor Engine rodando na porta " + port);
        System.out.println("  Health:    http://localhost:" + port + "/api/v1/health");
        System.out.println("  Dashboard: http://localhost:" + port + "/api/v1/dashboard");
        System.out.println("  API Key:   " + (apiKey.isBlank() ? "aberta (defina PARADISE_API_KEY em produção)" : "ativa (X-Paradise-Key)"));
        System.out.println("============================================================");
    }

    private void runOfflineCheck() {
        try {
            Instant now = Instant.now();
            AlertRules rules = store.getRules();
            for (VmSnapshot vm : store.getVmsSnapshot().values()) {
                Optional<AlertEvent> opt = evaluator.evaluateOffline(vm, rules, now);
                if (opt.isPresent()) {
                    AlertEvent evt = opt.get();
                    VmSnapshot offlineVm = new VmSnapshot(
                            vm.id(), vm.name(), vm.provider(), vm.projectId(), vm.zone(), vm.ip(), vm.os(),
                            vm.cpuPercent(), vm.memoryTotalGb(), vm.memoryUsedGb(), vm.memoryPercent(),
                            vm.uptimeSeconds(), vm.disks(), vm.topConsumers(), vm.maxDiskPercent(),
                            "offline", vm.lastSeenAt()
                    );
                    store.putVm(offlineVm);
                    store.addEvents(List.of(evt));
                    dispatcher.dispatchAll(evt, store.listChannels());
                    System.out.println("[PARADISE-WATCHDOG] " + evt.message());
                }
            }
        } catch (Exception e) {
            System.err.println("[PARADISE-WATCHDOG] Erro: " + e.getMessage());
        }
    }

    private void handleHealth(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("status", "ok");
        body.put("service", "paradise-java-monitor");
        body.put("javaVersion", System.getProperty("java.version"));
        body.put("timestamp", Instant.now().toString());
        sendJson(ex, 200, body);
    }

    private void handleDashboard(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!checkAuth(ex)) return;

        List<VmSnapshot> vms = store.listVms();
        List<AlertEvent> events = store.listEvents();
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
        summary.put("channelsEnabled", store.listChannels().stream().filter(NotificationChannel::enabled).count());

        Map<String, Object> body = new LinkedHashMap<>();
        body.put("summary", summary);
        body.put("rules", store.getRules().toMap());
        body.put("vms", vms.stream().map(VmSnapshot::toMap).toList());
        body.put("alerts", events.stream().map(AlertEvent::toMap).toList());
        body.put("channels", store.listChannels().stream().map(c -> c.toMap(true)).toList());
        sendJson(ex, 200, body);
    }

    private void handleHeartbeat(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Use POST"));
            return;
        }
        if (!checkAuth(ex)) return;

        try {
            Map<String, Object> m = MiniJson.parseObject(readBody(ex));
            String name = MiniJson.asString(m, "name", "vm-sem-nome");
            String id = MiniJson.asString(m, "id", name.toLowerCase().replaceAll("[^a-z0-9-]+", "-"));
            List<DiskPartition> disks = MonitorStore.parseDisks(m.get("disks"));
            List<TopConsumer> consumers = MonitorStore.parseConsumers(m.get("topConsumers"));
            double maxDisk = disks.stream().mapToDouble(DiskPartition::usedPercent).max().orElse(0.0);

            Instant now = Instant.now();
            VmSnapshot incoming = new VmSnapshot(
                    id,
                    name,
                    MiniJson.asString(m, "provider", "gcp"),
                    MiniJson.asString(m, "projectId", ""),
                    MiniJson.asString(m, "zone", ""),
                    MiniJson.asString(m, "ip", ""),
                    MiniJson.asString(m, "os", "linux"),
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
            VmSnapshot evaluated = new VmSnapshot(
                    incoming.id(), incoming.name(), incoming.provider(), incoming.projectId(),
                    incoming.zone(), incoming.ip(), incoming.os(), incoming.cpuPercent(),
                    incoming.memoryTotalGb(), incoming.memoryUsedGb(), incoming.memoryPercent(),
                    incoming.uptimeSeconds(), incoming.disks(), incoming.topConsumers(),
                    incoming.maxDiskPercent(), eval.vmStatus(), incoming.lastSeenAt()
            );

            store.putVm(evaluated);
            if (!eval.newEvents().isEmpty()) {
                store.addEvents(eval.newEvents());
                List<NotificationChannel> chs = store.listChannels();
                for (AlertEvent evt : eval.newEvents()) {
                    System.out.println("[PARADISE-ALERT] " + evt.severity().toUpperCase() + ": " + evt.message());
                    dispatcher.dispatchAll(evt, chs);
                }
            }

            Map<String, Object> resp = new LinkedHashMap<>();
            resp.put("ok", true);
            resp.put("vm", evaluated.toMap());
            resp.put("alertsTriggered", eval.newEvents().size());
            sendJson(ex, 200, resp);
        } catch (Exception e) {
            sendJson(ex, 400, Map.of("error", "Payload inválido: " + e.getMessage()));
        }
    }

    private void handleRules(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!checkAuth(ex)) return;

        if ("GET".equalsIgnoreCase(ex.getRequestMethod())) {
            sendJson(ex, 200, store.getRules().toMap());
            return;
        }
        if ("POST".equalsIgnoreCase(ex.getRequestMethod()) || "PUT".equalsIgnoreCase(ex.getRequestMethod())) {
            Map<String, Object> m = MiniJson.parseObject(readBody(ex));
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
            store.setRules(updated);
            sendJson(ex, 200, updated.toMap());
            return;
        }
        sendJson(ex, 405, Map.of("error", "Método não suportado"));
    }

    private void handleChannels(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!checkAuth(ex)) return;

        String path = ex.getRequestURI().getPath();
        String method = ex.getRequestMethod().toUpperCase();

        // POST /api/v1/channels/{id}/test
        if ("POST".equals(method) && path.endsWith("/test")) {
            String[] parts = path.split("/");
            String channelId = parts.length >= 5 ? parts[4] : "";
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
                sendJson(ex, 502, Map.of("ok", false, "error", e.getMessage()));
            }
            return;
        }

        if ("GET".equals(method)) {
            sendJson(ex, 200, Map.of("channels", store.listChannels().stream().map(c -> c.toMap(true)).toList()));
            return;
        }

        if ("POST".equals(method)) {
            Map<String, Object> m = MiniJson.parseObject(readBody(ex));
            String id = MiniJson.asString(m, "id", "ch-" + UUID.randomUUID().toString().substring(0, 8));
            NotificationChannel ch = new NotificationChannel(
                    id,
                    MiniJson.asString(m, "name", "Meu Canal"),
                    MiniJson.asString(m, "type", "discord"),
                    MiniJson.asString(m, "webhookUrl", ""),
                    MiniJson.asString(m, "telegramBotToken", ""),
                    MiniJson.asString(m, "telegramChatId", ""),
                    MiniJson.asBoolean(m, "enabled", true),
                    Instant.now().toString()
            );
            store.saveChannel(ch);
            sendJson(ex, 200, ch.toMap(true));
            return;
        }

        if ("DELETE".equals(method)) {
            String[] parts = path.split("/");
            String id = parts.length >= 5 ? parts[4] : "";
            boolean ok = store.deleteChannel(id);
            sendJson(ex, ok ? 200 : 404, Map.of("deleted", ok));
            return;
        }

        sendJson(ex, 405, Map.of("error", "Método não suportado"));
    }

    private void handleAlerts(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!checkAuth(ex)) return;

        String path = ex.getRequestURI().getPath();
        if ("POST".equalsIgnoreCase(ex.getRequestMethod()) && path.endsWith("/ack")) {
            String[] parts = path.split("/");
            String eventId = parts.length >= 5 ? parts[4] : "";
            boolean ok = store.acknowledgeEvent(eventId);
            sendJson(ex, ok ? 200 : 404, Map.of("acknowledged", ok));
            return;
        }
        sendJson(ex, 200, Map.of("alerts", store.listEvents().stream().map(AlertEvent::toMap).toList()));
    }

    private void handleVms(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!checkAuth(ex)) return;

        if ("DELETE".equalsIgnoreCase(ex.getRequestMethod())) {
            String[] parts = ex.getRequestURI().getPath().split("/");
            String vmId = parts.length >= 5 ? parts[4] : "";
            evaluator.clearVmState(vmId);
            boolean ok = store.deleteVm(vmId);
            sendJson(ex, ok ? 200 : 404, Map.of("deleted", ok));
            return;
        }
        sendJson(ex, 200, Map.of("vms", store.listVms().stream().map(VmSnapshot::toMap).toList()));
    }

    private void handleSimulateDiskFull(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!checkAuth(ex)) return;

        Instant now = Instant.now();
        VmSnapshot sim = new VmSnapshot(
                "gcp-vm-prod-01",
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
                "emergency",
                now.toString()
        );
        AlertEvaluator.EvaluationResult eval = evaluator.evaluateHeartbeat(sim, store.getRules(), now);
        store.putVm(sim);
        if (!eval.newEvents().isEmpty()) {
            store.addEvents(eval.newEvents());
            List<NotificationChannel> chs = store.listChannels();
            for (AlertEvent evt : eval.newEvents()) {
                dispatcher.dispatchAll(evt, chs);
            }
        }
        sendJson(ex, 200, Map.of("ok", true, "vm", sim.toMap(), "alertsTriggered", eval.newEvents().size()));
    }

    /**
     * Testa conectividade TCP real para um servidor SQL / PostgreSQL (host:port) e mede latência em ms.
     */
    private void handleDbPing(HttpExchange ex) throws IOException {
        if (handleCors(ex)) return;
        if (!"POST".equalsIgnoreCase(ex.getRequestMethod())) {
            sendJson(ex, 405, Map.of("error", "Use POST"));
            return;
        }
        if (!checkAuth(ex)) return;

        try {
            Map<String, Object> m = MiniJson.parseObject(readBody(ex));
            String host = MiniJson.asString(m, "host", "").trim();
            int port = MiniJson.asInt(m, "port", 5432);

            if (host.isBlank() || host.length() > 255 || !host.matches("^[a-zA-Z0-9._:-]+$")) {
                sendJson(ex, 400, Map.of("reachable", false, "error", "Host inválido."));
                return;
            }
            if (port < 1 || port > 65535) {
                sendJson(ex, 400, Map.of("reachable", false, "error", "Porta inválida (1-65535)."));
                return;
            }

            long start = System.nanoTime();
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(host, port), 3000);
                long latencyMs = Math.max(1, (System.nanoTime() - start) / 1_000_000L);
                Map<String, Object> resp = new LinkedHashMap<>();
                resp.put("reachable", true);
                resp.put("host", host);
                resp.put("port", port);
                resp.put("latencyMs", latencyMs);
                resp.put("checkedAt", Instant.now().toString());
                sendJson(ex, 200, resp);
            } catch (Exception connErr) {
                long latencyMs = Math.max(1, (System.nanoTime() - start) / 1_000_000L);
                Map<String, Object> resp = new LinkedHashMap<>();
                resp.put("reachable", false);
                resp.put("host", host);
                resp.put("port", port);
                resp.put("latencyMs", latencyMs);
                resp.put("error", connErr.getMessage() != null ? connErr.getMessage() : "Conexão recusada ou timeout");
                resp.put("checkedAt", Instant.now().toString());
                sendJson(ex, 200, resp);
            }
        } catch (Exception e) {
            sendJson(ex, 400, Map.of("reachable", false, "error", e.getMessage()));
        }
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
        if (!apiKey.equals(provided)) {
            sendJson(ex, 401, Map.of("error", "Chave X-Paradise-Key inválida ou ausente."));
            return false;
        }
        return true;
    }

    private boolean handleCors(HttpExchange ex) throws IOException {
        ex.getResponseHeaders().set("Access-Control-Allow-Origin", "*");
        ex.getResponseHeaders().set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
        ex.getResponseHeaders().set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Paradise-Key");
        if ("OPTIONS".equalsIgnoreCase(ex.getRequestMethod())) {
            ex.sendResponseHeaders(204, -1);
            ex.close();
            return true;
        }
        return false;
    }

    private String readBody(HttpExchange ex) throws IOException {
        try (InputStream is = ex.getRequestBody()) {
            return new String(is.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private void sendJson(HttpExchange ex, int status, Object payload) throws IOException {
        byte[] bytes = MiniJson.stringify(payload).getBytes(StandardCharsets.UTF_8);
        ex.getResponseHeaders().set("Content-Type", "application/json; charset=utf-8");
        ex.sendResponseHeaders(status, bytes.length);
        try (OutputStream os = ex.getResponseBody()) {
            os.write(bytes);
        }
    }
}
