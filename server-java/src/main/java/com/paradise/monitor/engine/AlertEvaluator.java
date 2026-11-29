package com.paradise.monitor.engine;

import com.paradise.monitor.model.MonitorModels.*;

import java.time.Duration;
import java.time.Instant;
import java.util.*;

/**
 * Motor de avaliação de alertas de infraestrutura (Disco Cheio, RAM, CPU e VM Offline)
 * com controle de cooldown anti-spam e escalonamento automático por severidade.
 */
public class AlertEvaluator {
    private static final Map<String, Integer> SEVERITY_RANK = Map.of(
            "healthy", 0,
            "resolved", 0,
            "warning", 1,
            "critical", 2,
            "emergency", 3
    );

    public record EvaluationResult(String vmStatus, List<AlertEvent> newEvents) {}

    // key = vmId:metric:target -> last fired severity + instant
    private final Map<String, FiredState> activeStates = new HashMap<>();

    private record FiredState(String severity, Instant lastNotifiedAt) {}

    public synchronized EvaluationResult evaluateHeartbeat(VmSnapshot vm, AlertRules rules, Instant now) {
        List<AlertEvent> events = new ArrayList<>();
        int worstRank = 0;

        // Se a VM voltou de offline, registra resolução
        String offlineKey = vm.id() + ":offline:system";
        if (activeStates.containsKey(offlineKey)) {
            activeStates.remove(offlineKey);
            events.add(createEvent(
                    vm.id(), vm.name(), "offline", "system", "resolved",
                    0, rules.offlineTimeoutMinutes(),
                    "VM " + vm.name() + " voltou a ficar ONLINE!",
                    "Heartbeat restabelecido em " + now.toString(),
                    now
            ));
        }

        // 1) Avaliar TODAS as partições de disco
        String consumersHint = formatTopConsumers(vm.topConsumers());
        for (DiskPartition disk : vm.disks()) {
            String key = vm.id() + ":disk:" + disk.mount();
            String sev = classifyDisk(disk.usedPercent(), rules);
            int rank = SEVERITY_RANK.getOrDefault(sev, 0);
            if (rank > worstRank) worstRank = rank;

            if (rank > 0) {
                double threshold = switch (sev) {
                    case "emergency" -> rules.diskEmergencyPercent();
                    case "critical" -> rules.diskCriticalPercent();
                    default -> rules.diskWarningPercent();
                };
                if (shouldFire(key, sev, rules.cooldownMinutes(), now)) {
                    String msg = String.format(
                            "DISCO QUASE CHEIO em %s (%s): %.1f%% usado (%.2f GB livre de %.2f GB)",
                            vm.name(), disk.mount(), disk.usedPercent(), disk.freeGb(), disk.totalGb()
                    );
                    String details = "Limite atingido: " + threshold + "%. "
                            + (consumersHint.isBlank()
                            ? "Dica: rode `df -h` e `du -xhd 1 /var | sort -h` na VM."
                            : "Maiores consumidores: " + consumersHint);
                    events.add(createEvent(vm.id(), vm.name(), "disk", disk.mount(), sev,
                            disk.usedPercent(), threshold, msg, details, now));
                    activeStates.put(key, new FiredState(sev, now));
                }
            } else if (activeStates.containsKey(key)) {
                activeStates.remove(key);
                String msg = String.format(
                        "Disco normalizado em %s (%s): %.1f%% usado (%.2f GB livre)",
                        vm.name(), disk.mount(), disk.usedPercent(), disk.freeGb()
                );
                events.add(createEvent(vm.id(), vm.name(), "disk", disk.mount(), "resolved",
                        disk.usedPercent(), rules.diskWarningPercent(), msg, "", now));
            }
        }

        // 2) Avaliar Memória RAM
        String memKey = vm.id() + ":memory:ram";
        if (vm.memoryPercent() >= rules.memoryCriticalPercent()) {
            if (2 > worstRank) worstRank = 2;
            if (shouldFire(memKey, "critical", rules.cooldownMinutes(), now)) {
                String msg = String.format(
                        "RAM CRÍTICA em %s: %.1f%% usada (%.2f / %.2f GB)",
                        vm.name(), vm.memoryPercent(), vm.memoryUsedGb(), vm.memoryTotalGb()
                );
                events.add(createEvent(vm.id(), vm.name(), "memory", "ram", "critical",
                        vm.memoryPercent(), rules.memoryCriticalPercent(), msg, "", now));
                activeStates.put(memKey, new FiredState("critical", now));
            }
        } else if (activeStates.containsKey(memKey)) {
            activeStates.remove(memKey);
            events.add(createEvent(vm.id(), vm.name(), "memory", "ram", "resolved",
                    vm.memoryPercent(), rules.memoryCriticalPercent(),
                    "Memória RAM normalizada em " + vm.name() + " (" + String.format("%.1f%%", vm.memoryPercent()) + ")",
                    "", now));
        }

        // 3) Avaliar CPU
        String cpuKey = vm.id() + ":cpu:total";
        if (vm.cpuPercent() >= rules.cpuCriticalPercent()) {
            if (1 > worstRank) worstRank = 1;
            if (shouldFire(cpuKey, "warning", rules.cooldownMinutes(), now)) {
                String msg = String.format("CPU ALTA em %s: %.1f%%", vm.name(), vm.cpuPercent());
                events.add(createEvent(vm.id(), vm.name(), "cpu", "total", "warning",
                        vm.cpuPercent(), rules.cpuCriticalPercent(), msg, "", now));
                activeStates.put(cpuKey, new FiredState("warning", now));
            }
        } else if (activeStates.containsKey(cpuKey)) {
            activeStates.remove(cpuKey);
        }

        String vmStatus = switch (worstRank) {
            case 3 -> "emergency";
            case 2 -> "critical";
            case 1 -> "warning";
            default -> "healthy";
        };

        return new EvaluationResult(vmStatus, events);
    }

    public synchronized Optional<AlertEvent> evaluateOffline(VmSnapshot vm, AlertRules rules, Instant now) {
        if (vm.lastSeenAt() == null || vm.lastSeenAt().isBlank()) return Optional.empty();
        Instant lastSeen = Instant.parse(vm.lastSeenAt());
        long minutesSilent = Duration.between(lastSeen, now).toMinutes();
        if (minutesSilent < rules.offlineTimeoutMinutes()) {
            return Optional.empty();
        }
        String key = vm.id() + ":offline:system";
        if (!shouldFire(key, "critical", Math.max(rules.cooldownMinutes(), 10), now)) {
            return Optional.empty();
        }
        activeStates.put(key, new FiredState("critical", now));
        String msg = String.format(
                "VM OFFLINE / SEM RESPOSTA: %s não envia heartbeat há %d minutos!",
                vm.name(), minutesSilent
        );
        return Optional.of(createEvent(
                vm.id(), vm.name(), "offline", "system", "critical",
                minutesSilent, rules.offlineTimeoutMinutes(),
                msg,
                "Verifique se a VM no Google Cloud parou, travou por disco cheio ou se o agente parou.",
                now
        ));
    }

    public synchronized void clearVmState(String vmId) {
        activeStates.keySet().removeIf(k -> k.startsWith(vmId + ":"));
    }

    private String classifyDisk(double usedPercent, AlertRules rules) {
        if (usedPercent >= rules.diskEmergencyPercent()) return "emergency";
        if (usedPercent >= rules.diskCriticalPercent()) return "critical";
        if (usedPercent >= rules.diskWarningPercent()) return "warning";
        return "healthy";
    }

    private boolean shouldFire(String key, String newSeverity, int cooldownMinutes, Instant now) {
        FiredState prev = activeStates.get(key);
        if (prev == null) return true;
        int prevRank = SEVERITY_RANK.getOrDefault(prev.severity(), 0);
        int newRank = SEVERITY_RANK.getOrDefault(newSeverity, 0);
        // Se piorou a severidade (ex: warning -> critical -> emergency), alerta imediatamente!
        if (newRank > prevRank) return true;
        long elapsedMin = Duration.between(prev.lastNotifiedAt(), now).toMinutes();
        return elapsedMin >= Math.max(1, cooldownMinutes);
    }

    private static String formatTopConsumers(List<TopConsumer> list) {
        if (list == null || list.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        int limit = Math.min(3, list.size());
        for (int i = 0; i < limit; i++) {
            TopConsumer c = list.get(i);
            if (i > 0) sb.append(", ");
            if (c.sizeMb() >= 1024) {
                sb.append(c.path()).append(" (").append(String.format("%.1f GB", c.sizeMb() / 1024.0)).append(")");
            } else {
                sb.append(c.path()).append(" (").append(String.format("%.0f MB", c.sizeMb())).append(")");
            }
        }
        return sb.toString();
    }

    private static AlertEvent createEvent(
            String vmId,
            String vmName,
            String metric,
            String target,
            String severity,
            double value,
            double threshold,
            String message,
            String details,
            Instant now
    ) {
        return new AlertEvent(
                "evt-" + UUID.randomUUID().toString().substring(0, 8),
                vmId,
                vmName,
                metric,
                target,
                severity,
                value,
                threshold,
                message,
                details,
                false,
                now.toString(),
                ""
        );
    }
}
