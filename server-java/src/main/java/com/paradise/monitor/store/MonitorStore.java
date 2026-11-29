package com.paradise.monitor.store;

import com.paradise.monitor.model.MonitorModels.*;
import com.paradise.monitor.util.MiniJson;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.time.Instant;
import java.util.*;

/**
 * Repositório thread-safe em memória com persistência atômica em arquivo JSON local.
 */
public class MonitorStore {
    private static final int MAX_EVENTS = 150;

    private final Path dataFile;
    private final Map<String, VmSnapshot> vms = new LinkedHashMap<>();
    private final List<AlertEvent> events = new ArrayList<>();
    private final List<NotificationChannel> channels = new ArrayList<>();
    private AlertRules rules = AlertRules.defaults();

    public MonitorStore(Path dataFile) {
        this.dataFile = dataFile;
        load();
    }

    public synchronized Map<String, VmSnapshot> getVmsSnapshot() {
        return new LinkedHashMap<>(vms);
    }

    public synchronized List<VmSnapshot> listVms() {
        List<VmSnapshot> list = new ArrayList<>(vms.values());
        list.sort(Comparator.comparingDouble(VmSnapshot::maxDiskPercent).reversed());
        return list;
    }

    public synchronized void putVm(VmSnapshot vm) {
        vms.put(vm.id(), vm);
        save();
    }

    public synchronized boolean deleteVm(String vmId) {
        VmSnapshot removed = vms.remove(vmId);
        if (removed != null) {
            save();
            return true;
        }
        return false;
    }

    public synchronized AlertRules getRules() {
        return rules;
    }

    public synchronized void setRules(AlertRules newRules) {
        this.rules = newRules;
        save();
    }

    public synchronized List<AlertEvent> listEvents() {
        return new ArrayList<>(events);
    }

    public synchronized void addEvents(List<AlertEvent> newEvents) {
        if (newEvents.isEmpty()) return;
        for (AlertEvent evt : newEvents) {
            events.add(0, evt);
        }
        while (events.size() > MAX_EVENTS) {
            events.remove(events.size() - 1);
        }
        save();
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
                save();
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
        save();
        return ch;
    }

    public synchronized boolean deleteChannel(String channelId) {
        boolean removed = channels.removeIf(c -> c.id().equals(channelId));
        if (removed) save();
        return removed;
    }

    public synchronized Optional<NotificationChannel> findChannel(String channelId) {
        return channels.stream().filter(c -> c.id().equals(channelId)).findFirst();
    }

    private synchronized void save() {
        try {
            if (dataFile.getParent() != null) {
                Files.createDirectories(dataFile.getParent());
            }
            Map<String, Object> root = new LinkedHashMap<>();
            root.put("rules", rules.toMap());
            root.put("vms", vms.values().stream().map(VmSnapshot::toMap).toList());
            root.put("events", events.stream().map(AlertEvent::toMap).toList());
            root.put("channels", channels.stream().map(c -> c.toMap(false)).toList());

            String json = MiniJson.stringify(root);
            Path tmp = dataFile.resolveSibling(dataFile.getFileName() + ".tmp");
            Files.writeString(tmp, json, StandardCharsets.UTF_8);
            try {
                Files.move(tmp, dataFile, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
            } catch (AtomicMoveNotSupportedException e) {
                Files.move(tmp, dataFile, StandardCopyOption.REPLACE_EXISTING);
            }
        } catch (IOException e) {
            System.err.println("[PARADISE-STORE] Erro ao salvar estado: " + e.getMessage());
        }
    }

    @SuppressWarnings("unchecked")
    private synchronized void load() {
        if (!Files.exists(dataFile)) return;
        try {
            String raw = Files.readString(dataFile, StandardCharsets.UTF_8);
            if (raw.isBlank()) return;
            Map<String, Object> root = MiniJson.parseObject(raw);

            if (root.get("rules") instanceof Map<?, ?> rObj) {
                Map<String, Object> r = (Map<String, Object>) rObj;
                this.rules = new AlertRules(
                        MiniJson.asDouble(r, "diskWarningPercent", 75),
                        MiniJson.asDouble(r, "diskCriticalPercent", 85),
                        MiniJson.asDouble(r, "diskEmergencyPercent", 92),
                        MiniJson.asDouble(r, "memoryCriticalPercent", 90),
                        MiniJson.asDouble(r, "cpuCriticalPercent", 95),
                        MiniJson.asInt(r, "offlineTimeoutMinutes", 3),
                        MiniJson.asInt(r, "cooldownMinutes", 15)
                );
            }

            if (root.get("vms") instanceof List<?> list) {
                for (Object item : list) {
                    if (!(item instanceof Map<?, ?> vmObj)) continue;
                    Map<String, Object> m = (Map<String, Object>) vmObj;
                    List<DiskPartition> disks = parseDisks(m.get("disks"));
                    List<TopConsumer> consumers = parseConsumers(m.get("topConsumers"));
                    VmSnapshot vm = new VmSnapshot(
                            MiniJson.asString(m, "id", ""),
                            MiniJson.asString(m, "name", "vm"),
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
                            MiniJson.asDouble(m, "maxDiskPercent", 0),
                            MiniJson.asString(m, "status", "healthy"),
                            MiniJson.asString(m, "lastSeenAt", Instant.now().toString())
                    );
                    if (!vm.id().isBlank()) vms.put(vm.id(), vm);
                }
            }

            if (root.get("events") instanceof List<?> list) {
                for (Object item : list) {
                    if (!(item instanceof Map<?, ?> eObj)) continue;
                    Map<String, Object> m = (Map<String, Object>) eObj;
                    events.add(new AlertEvent(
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
                    channels.add(new NotificationChannel(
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
        } catch (Exception e) {
            System.err.println("[PARADISE-STORE] Erro ao carregar estado inicial: " + e.getMessage());
        }
    }

    @SuppressWarnings("unchecked")
    public static List<DiskPartition> parseDisks(Object raw) {
        List<DiskPartition> out = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return out;
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> dObj)) continue;
            Map<String, Object> d = (Map<String, Object>) dObj;
            out.add(new DiskPartition(
                    MiniJson.asString(d, "mount", "/"),
                    MiniJson.asString(d, "filesystem", ""),
                    MiniJson.asDouble(d, "totalGb", 0),
                    MiniJson.asDouble(d, "usedGb", 0),
                    MiniJson.asDouble(d, "freeGb", 0),
                    MiniJson.asDouble(d, "usedPercent", 0)
            ));
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    public static List<TopConsumer> parseConsumers(Object raw) {
        List<TopConsumer> out = new ArrayList<>();
        if (!(raw instanceof List<?> list)) return out;
        for (Object item : list) {
            if (!(item instanceof Map<?, ?> cObj)) continue;
            Map<String, Object> c = (Map<String, Object>) cObj;
            out.add(new TopConsumer(
                    MiniJson.asString(c, "path", ""),
                    MiniJson.asDouble(c, "sizeMb", 0)
            ));
        }
        return out;
    }
}
