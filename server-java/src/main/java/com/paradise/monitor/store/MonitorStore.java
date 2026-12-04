package com.paradise.monitor.store;

import com.paradise.monitor.model.MonitorModels.*;
import com.paradise.monitor.util.MiniJson;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermission;
import java.nio.file.attribute.PosixFilePermissions;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;

/**
 * Repositório thread-safe em memória com persistência atômica (debounced) em arquivo JSON local.
 * <p>
 * Alterações marcam o estado como "sujo"; um flusher em background grava a cada ~5s
 * e {@link #flush()} deve ser chamado no shutdown.
 */
public class MonitorStore {
    private static final int MAX_EVENTS = 150;
    public static final int MAX_VMS = 500;
    public static final int MAX_DISKS_PER_VM = 32;
    public static final int MAX_CONSUMERS_PER_VM = 20;
    public static final int MAX_STRING_LENGTH = 200;
    private static final long FLUSH_INTERVAL_SECONDS = 5;
    private static final Set<PosixFilePermission> OWNER_RW = PosixFilePermissions.fromString("rw-------");

    private final Path dataFile;
    private final Map<String, VmSnapshot> vms = new LinkedHashMap<>();
    private final List<AlertEvent> events = new ArrayList<>();
    private final List<NotificationChannel> channels = new ArrayList<>();
    private AlertRules rules = AlertRules.defaults();
    private boolean dirty = false;
    private final Object writeLock = new Object();
    private final ScheduledExecutorService flusher;

    public MonitorStore(Path dataFile) {
        this.dataFile = dataFile;
        load();
        this.flusher = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "paradise-store-flusher");
            t.setDaemon(true);
            return t;
        });
        this.flusher.scheduleWithFixedDelay(() -> {
            try {
                flush();
            } catch (Throwable t) {
                System.err.println("[PARADISE-STORE] Erro no flush em background: " + t);
            }
        }, FLUSH_INTERVAL_SECONDS, FLUSH_INTERVAL_SECONDS, TimeUnit.SECONDS);
    }

    public synchronized Map<String, VmSnapshot> getVmsSnapshot() {
        return new LinkedHashMap<>(vms);
    }

    public synchronized List<VmSnapshot> listVms() {
        List<VmSnapshot> list = new ArrayList<>(vms.values());
        list.sort(Comparator.comparingDouble(VmSnapshot::maxDiskPercent).reversed());
        return list;
    }

    /** true se a VM já existe ou se ainda há espaço para uma nova (limite {@value #MAX_VMS}). */
    public synchronized boolean canAcceptVm(String vmId) {
        return vms.containsKey(vmId) || vms.size() < MAX_VMS;
    }

    /** Insere/atualiza a VM. Retorna false se o limite de VMs foi atingido. */
    public synchronized boolean putVm(VmSnapshot vm) {
        if (!canAcceptVm(vm.id())) return false;
        vms.put(vm.id(), vm);
        markDirty();
        return true;
    }

    /**
     * Marca a VM como offline de forma atômica (sem TOCTOU): só altera se o {@code lastSeenAt}
     * atual ainda for igual ao {@code expectedLastSeenAt} lido pelo watchdog. O {@code decider}
     * é executado sob o lock do store e decide se um evento de offline deve ser emitido.
     *
     * @return o evento emitido, ou vazio se a VM recebeu heartbeat nesse meio tempo / não deve alertar.
     */
    public synchronized Optional<AlertEvent> markOfflineIfStale(
            String vmId, String expectedLastSeenAt, Function<VmSnapshot, Optional<AlertEvent>> decider) {
        VmSnapshot vm = vms.get(vmId);
        if (vm == null || !Objects.equals(vm.lastSeenAt(), expectedLastSeenAt)) {
            return Optional.empty();
        }
        Optional<AlertEvent> evt = decider.apply(vm);
        if (evt.isEmpty()) return evt;
        if (!"offline".equals(vm.status())) {
            vms.put(vmId, new VmSnapshot(
                    vm.id(), vm.name(), vm.provider(), vm.projectId(), vm.zone(), vm.ip(), vm.os(),
                    vm.cpuPercent(), vm.memoryTotalGb(), vm.memoryUsedGb(), vm.memoryPercent(),
                    vm.uptimeSeconds(), vm.disks(), vm.topConsumers(), vm.maxDiskPercent(),
                    "offline", vm.lastSeenAt()
            ));
        }
        addEventsInternal(List.of(evt.get()));
        markDirty();
        return evt;
    }

    public synchronized boolean deleteVm(String vmId) {
        VmSnapshot removed = vms.remove(vmId);
        if (removed != null) {
            markDirty();
            return true;
        }
        return false;
    }

    public synchronized AlertRules getRules() {
        return rules;
    }

    public synchronized void setRules(AlertRules newRules) {
        this.rules = newRules;
        markDirty();
    }

    public synchronized List<AlertEvent> listEvents() {
        return new ArrayList<>(events);
    }

    public synchronized void addEvents(List<AlertEvent> newEvents) {
        if (newEvents.isEmpty()) return;
        addEventsInternal(newEvents);
        markDirty();
    }

    private void addEventsInternal(List<AlertEvent> newEvents) {
        for (AlertEvent evt : newEvents) {
            events.add(0, evt);
        }
        while (events.size() > MAX_EVENTS) {
            events.remove(events.size() - 1);
        }
    }

    public synchronized boolean acknowledgeEvent(String eventId) {
        for (int i = 0; i < events.size(); i++) {
            AlertEvent e = events.get(i);
            if (e.id().equals(eventId)) {
                events.set(i, new AlertEvent(
                        e.id(), e.vmId(), e.vmName(), e.metric(), e.target(), e.severity(),
                        e.value(), e.threshold(), e.message(), e.details(),
                        true, e.createdAt(), Instant.now().toString()
                ));
                markDirty();
                return true;
            }
        }
        return false;
    }

    public synchronized List<NotificationChannel> listChannels() {
        return new ArrayList<>(channels);
    }

    public synchronized NotificationChannel saveChannel(NotificationChannel ch) {
        channels.removeIf(c -> c.id().equals(ch.id()));
        channels.add(ch);
        markDirty();
        return ch;
    }

    public synchronized boolean deleteChannel(String channelId) {
        boolean removed = channels.removeIf(c -> c.id().equals(channelId));
        if (removed) markDirty();
        return removed;
    }

    public synchronized Optional<NotificationChannel> findChannel(String channelId) {
        return channels.stream().filter(c -> c.id().equals(channelId)).findFirst();
    }

    private synchronized void markDirty() {
        dirty = true;
    }

    public synchronized boolean isDirty() {
        return dirty;
    }

    /**
     * Grava o estado em disco se houver alterações pendentes. Escrita atômica: arquivo temporário
     * + move ATOMIC_MOVE/REPLACE_EXISTING. Em POSIX o arquivo fica com permissão rw-------.
     */
    public void flush() {
        synchronized (writeLock) {
            String json;
            synchronized (this) {
                if (!dirty) return;
                Map<String, Object> root = new LinkedHashMap<>();
                root.put("rules", rules.toMap());
                root.put("vms", vms.values().stream().map(VmSnapshot::toMap).toList());
                root.put("events", events.stream().map(AlertEvent::toMap).toList());
                root.put("channels", channels.stream().map(c -> c.toMap(false)).toList());
                try {
                    json = MiniJson.stringify(root);
                } catch (RuntimeException e) {
                    System.err.println("[PARADISE-STORE] Erro ao serializar estado: " + e.getMessage());
                    return;
                }
                dirty = false;
            }
            try {
                writeAtomically(json);
            } catch (IOException | RuntimeException e) {
                System.err.println("[PARADISE-STORE] Erro ao salvar estado: " + e.getMessage());
                synchronized (this) {
                    dirty = true;
                }
            }
        }
    }

    /** Para o flusher em background e grava o estado pendente. */
    public void close() {
        flusher.shutdownNow();
        flush();
    }

    private void writeAtomically(String json) throws IOException {
        Path parent = dataFile.toAbsolutePath().getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        Path tmp = dataFile.resolveSibling(dataFile.getFileName() + ".tmp");
        Files.deleteIfExists(tmp);
        boolean posix = FileSystems.getDefault().supportedFileAttributeViews().contains("posix");
        if (posix) {
            try {
                Files.createFile(tmp, PosixFilePermissions.asFileAttribute(OWNER_RW));
            } catch (UnsupportedOperationException ignored) {
                // sistema de arquivos sem suporte: segue sem atributos
            }
        }
        Files.writeString(tmp, json, StandardCharsets.UTF_8,
                StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING, StandardOpenOption.WRITE);
        try {
            Files.move(tmp, dataFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (AtomicMoveNotSupportedException e) {
            Files.move(tmp, dataFile, StandardCopyOption.REPLACE_EXISTING);
        }
        if (posix) {
            try {
                Files.setPosixFilePermissions(dataFile, OWNER_RW);
            } catch (UnsupportedOperationException | IOException ignored) {
                // melhor esforço
            }
        }
    }

    @SuppressWarnings("unchecked")
    private synchronized void load() {
        if (!Files.exists(dataFile)) return;
        try {
            String raw = Files.readString(dataFile, StandardCharsets.UTF_8);
            if (raw.isBlank()) return;
            Map<String, Object> root = MiniJson.parseObject(raw);

            AlertRules loadedRules = AlertRules.defaults();
            Map<String, VmSnapshot> loadedVms = new LinkedHashMap<>();
            List<AlertEvent> loadedEvents = new ArrayList<>();
            List<NotificationChannel> loadedChannels = new ArrayList<>();

            if (root.get("rules") instanceof Map<?, ?> rObj) {
                Map<String, Object> r = (Map<String, Object>) rObj;
                AlertRules candidate = new AlertRules(
                        MiniJson.asDouble(r, "diskWarningPercent", 75),
                        MiniJson.asDouble(r, "diskCriticalPercent", 85),
                        MiniJson.asDouble(r, "diskEmergencyPercent", 92),
                        MiniJson.asDouble(r, "memoryCriticalPercent", 90),
                        MiniJson.asDouble(r, "cpuCriticalPercent", 95),
                        MiniJson.asInt(r, "offlineTimeoutMinutes", 3),
                        MiniJson.asInt(r, "cooldownMinutes", 15)
                );
                String err = candidate.validationError();
                if (err == null) {
                    loadedRules = candidate;
                } else {
                    System.err.println("[PARADISE-STORE] Regras persistidas inválidas (" + err + "); usando padrões.");
                }
            }

            if (root.get("vms") instanceof List<?> list) {
                for (Object item : list) {
                    if (!(item instanceof Map<?, ?> vmObj)) continue;
                    if (loadedVms.size() >= MAX_VMS) break;
                    Map<String, Object> m = (Map<String, Object>) vmObj;
                    List<DiskPartition> disks = parseDisks(m.get("disks"));
                    List<TopConsumer> consumers = parseConsumers(m.get("topConsumers"));
                    VmSnapshot vm = new VmSnapshot(
                            limit(MiniJson.asString(m, "id", "")),
                            limit(MiniJson.asString(m, "name", "vm")),
                            limit(MiniJson.asString(m, "provider", "gcp")),
                            limit(MiniJson.asString(m, "projectId", "")),
                            limit(MiniJson.asString(m, "zone", "")),
                            limit(MiniJson.asString(m, "ip", "")),
                            limit(MiniJson.asString(m, "os", "linux")),
                            MiniJson.asDouble(m, "cpuPercent", 0),
                            MiniJson.asDouble(m, "memoryTotalGb", 0),
                            MiniJson.asDouble(m, "memoryUsedGb", 0),
                            MiniJson.asDouble(m, "memoryPercent", 0),
                            MiniJson.asLong(m, "uptimeSeconds", 0),
                            disks,
                            consumers,
                            MiniJson.asDouble(m, "maxDiskPercent", 0),
                            MiniJson.asString(m, "status", "healthy"),
                            MiniJson.asString(m, "lastSeenAt", Instant.now().toString())
                    );
                    if (!vm.id().isBlank()) loadedVms.put(vm.id(), vm);
                }
            }

            if (root.get("events") instanceof List<?> list) {
                for (Object item : list) {
                    if (!(item instanceof Map<?, ?> eObj)) continue;
                    if (loadedEvents.size() >= MAX_EVENTS) break;
                    Map<String, Object> m = (Map<String, Object>) eObj;
                    loadedEvents.add(new AlertEvent(
                            MiniJson.asString(m, "id", ""),
                            MiniJson.asString(m, "vmId", ""),
                            MiniJson.asString(m, "vmName", ""),
                            MiniJson.asString(m, "metric", "disk"),
                            MiniJson.asString(m, "target", "/"),
                            MiniJson.asString(m, "severity", "warning"),
                            MiniJson.asDouble(m, "value", 0),
                            MiniJson.asDouble(m, "threshold", 0),
                            MiniJson.asString(m, "message", ""),
                            MiniJson.asString(m, "details", ""),
                            MiniJson.asBoolean(m, "acknowledged", false),
                            MiniJson.asString(m, "createdAt", Instant.now().toString()),
                            MiniJson.asString(m, "acknowledgedAt", "")
                    ));
                }
            }

            if (root.get("channels") instanceof List<?> list) {
                for (Object item : list) {
                    if (!(item instanceof Map<?, ?> cObj)) continue;
                    Map<String, Object> m = (Map<String, Object>) cObj;
                    loadedChannels.add(new NotificationChannel(
                            MiniJson.asString(m, "id", ""),
                            MiniJson.asString(m, "name", "Canal"),
                            MiniJson.asString(m, "type", "discord"),
                            MiniJson.asString(m, "webhookUrl", ""),
                            MiniJson.asString(m, "telegramBotToken", ""),
                            MiniJson.asString(m, "telegramChatId", ""),
                            MiniJson.asBoolean(m, "enabled", true),
                            MiniJson.asString(m, "createdAt", Instant.now().toString())
                    ));
                }
            }

            this.rules = loadedRules;
            this.vms.putAll(loadedVms);
            this.events.addAll(loadedEvents);
            this.channels.addAll(loadedChannels);
        } catch (Exception | StackOverflowError e) {
            System.err.println("[PARADISE-STORE] Erro ao carregar estado inicial: " + e.getMessage());
            quarantineCorruptFile();
            this.rules = AlertRules.defaults();
            this.vms.clear();
            this.events.clear();
            this.channels.clear();
        }
    }

    private void quarantineCorruptFile() {
        String stamp = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss'Z'")
                .withZone(ZoneOffset.UTC).format(Instant.now());
        Path target = dataFile.resolveSibling(dataFile.getFileName() + ".corrupt-" + stamp);
        try {
            Files.move(dataFile, target);
            System.err.println("[PARADISE-STORE] Arquivo de estado corrompido movido para " + target
                    + ". Iniciando com estado vazio.");
        } catch (IOException e) {
            System.err.println("[PARADISE-STORE] Não foi possível renomear o arquivo corrompido: " + e.getMessage());
        }
    }

    /** Trunca strings para {@value #MAX_STRING_LENGTH} caracteres. */
    public static String limit(String s) {
        if (s == null) return "";
        return s.length() > MAX_STRING_LENGTH ? s.substring(0, MAX_STRING_LENGTH) : s;
    }

    /**
     * Converte a lista de discos do JSON. Mantém no máximo {@value #MAX_DISKS_PER_VM} partições
     * (as mais cheias primeiro) e trunca strings longas.
     */
    @SuppressWarnings("unchecked")
    public static List<DiskPartition> parseDisks(Object raw) {
        List<DiskPartition> out = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return out;
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> dObj)) continue;
            Map<String, Object> d = (Map<String, Object>) dObj;
            out.add(new DiskPartition(
                    limit(MiniJson.asString(d, "mount", "/")),
                    limit(MiniJson.asString(d, "filesystem", "")),
                    MiniJson.asDouble(d, "totalGb", 0),
                    MiniJson.asDouble(d, "usedGb", 0),
                    MiniJson.asDouble(d, "freeGb", 0),
                    MiniJson.asDouble(d, "usedPercent", 0)
            ));
        }
        if (out.size() > MAX_DISKS_PER_VM) {
            out.sort(Comparator.comparingDouble(DiskPartition::usedPercent).reversed());
            out = new ArrayList<>(out.subList(0, MAX_DISKS_PER_VM));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    public static List<TopConsumer> parseConsumers(Object raw) {
        List<TopConsumer> out = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return out;
        for (Object item : list) {
            if (out.size() >= MAX_CONSUMERS_PER_VM) break;
            if (!(item instanceof Map<?, ?> cObj)) continue;
            Map<String, Object> c = (Map<String, Object>) cObj;
            out.add(new TopConsumer(
                    limit(MiniJson.asString(c, "path", "")),
                    MiniJson.asDouble(c, "sizeMb", 0)
            ));
        }
        return out;
    }
}
