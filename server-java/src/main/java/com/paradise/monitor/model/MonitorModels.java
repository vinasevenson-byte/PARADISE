package com.paradise.monitor.model;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class MonitorModels {
    private MonitorModels() {}

    public record DiskPartition(
            String mount,
            String filesystem,
            double totalGb,
            double usedGb,
            double freeGb,
            double usedPercent
    ) {
        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("mount", mount);
            m.put("filesystem", filesystem);
            m.put("totalGb", round2(totalGb));
            m.put("usedGb", round2(usedGb));
            m.put("freeGb", round2(freeGb));
            m.put("usedPercent", round2(usedPercent));
            return m;
        }
    }

    public record TopConsumer(String path, double sizeMb) {
        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("path", path);
            m.put("sizeMb", round2(sizeMb));
            return m;
        }
    }

    public record VmSnapshot(
            String id,
            String name,
            String provider,          // gcp | aws | azure | vps | local
            String projectId,
            String zone,
            String ip,
            String os,
            double cpuPercent,
            double memoryTotalGb,
            double memoryUsedGb,
            double memoryPercent,
            long uptimeSeconds,
            List<DiskPartition> disks,
            List<TopConsumer> topConsumers,
            double maxDiskPercent,
            String status,            // healthy | warning | critical | emergency | offline
            String lastSeenAt
    ) {
        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", id);
            m.put("name", name);
            m.put("provider", provider);
            m.put("projectId", projectId);
            m.put("zone", zone);
            m.put("ip", ip);
            m.put("os", os);
            m.put("cpuPercent", round2(cpuPercent));
            m.put("memoryTotalGb", round2(memoryTotalGb));
            m.put("memoryUsedGb", round2(memoryUsedGb));
            m.put("memoryPercent", round2(memoryPercent));
            m.put("uptimeSeconds", uptimeSeconds);
            m.put("disks", disks.stream().map(DiskPartition::toMap).toList());
            m.put("topConsumers", topConsumers.stream().map(TopConsumer::toMap).toList());
            m.put("maxDiskPercent", round2(maxDiskPercent));
            m.put("status", status);
            m.put("lastSeenAt", lastSeenAt);
            return m;
        }
    }

    public record AlertRules(
            double diskWarningPercent,
            double diskCriticalPercent,
            double diskEmergencyPercent,
            double memoryCriticalPercent,
            double cpuCriticalPercent,
            int offlineTimeoutMinutes,
            int cooldownMinutes
    ) {
        public static AlertRules defaults() {
            return new AlertRules(75.0, 85.0, 92.0, 90.0, 95.0, 3, 15);
        }

        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("diskWarningPercent", diskWarningPercent);
            m.put("diskCriticalPercent", diskCriticalPercent);
            m.put("diskEmergencyPercent", diskEmergencyPercent);
            m.put("memoryCriticalPercent", memoryCriticalPercent);
            m.put("cpuCriticalPercent", cpuCriticalPercent);
            m.put("offlineTimeoutMinutes", offlineTimeoutMinutes);
            m.put("cooldownMinutes", cooldownMinutes);
            return m;
        }
    }

    public record NotificationChannel(
            String id,
            String name,
            String type,          // discord | telegram | slack | webhook
            String webhookUrl,    // discord / slack / generic webhook URL
            String telegramBotToken,
            String telegramChatId,
            boolean enabled,
            String createdAt
    ) {
        public Map<String, Object> toMap(boolean maskSecrets) {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", id);
            m.put("name", name);
            m.put("type", type);
            m.put("webhookUrl", maskSecrets ? mask(webhookUrl) : webhookUrl);
            m.put("telegramBotToken", maskSecrets ? mask(telegramBotToken) : telegramBotToken);
            m.put("telegramChatId", telegramChatId);
            m.put("enabled", enabled);
            m.put("createdAt", createdAt);
            return m;
        }

        private static String mask(String val) {
            if (val == null || val.isBlank()) return "";
            if (val.length() <= 14) return "••••••";
            return val.substring(0, 10) + "••••" + val.substring(val.length() - 4);
        }
    }

    public record AlertEvent(
            String id,
            String vmId,
            String vmName,
            String metric,        // disk | memory | cpu | offline
            String target,        // ex: "/" ou "system"
            String severity,      // warning | critical | emergency | resolved
            double value,
            double threshold,
            String message,
            String details,
            boolean acknowledged,
            String createdAt,
            String acknowledgedAt
    ) {
        public Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("id", id);
            m.put("vmId", vmId);
            m.put("vmName", vmName);
            m.put("metric", metric);
            m.put("target", target);
            m.put("severity", severity);
            m.put("value", round2(value));
            m.put("threshold", round2(threshold));
            m.put("message", message);
            m.put("details", details);
            m.put("acknowledged", acknowledged);
            m.put("createdAt", createdAt);
            m.put("acknowledgedAt", acknowledgedAt);
            return m;
        }
    }

    public static double round2(double value) {
        return Math.round(value * 100.0) / 100.0;
    }
}
