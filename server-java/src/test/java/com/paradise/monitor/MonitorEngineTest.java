package com.paradise.monitor;

import com.paradise.monitor.engine.AlertEvaluator;
import com.paradise.monitor.model.MonitorModels.*;
import com.paradise.monitor.util.MiniJson;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;

public class MonitorEngineTest {
    public static void main(String[] args) {
        testMiniJsonRoundtrip();
        testDiskAlertEscalationAndRecovery();
        testOfflineDetection();
        System.out.println("✓ Todos os testes do PARADISE Java Monitor passaram!");
    }

    private static void testMiniJsonRoundtrip() {
        String json = "{\"name\":\"vm-gcp-01\",\"disks\":[{\"mount\":\"/\",\"usedPercent\":93.5}],\"ok\":true}";
        Map<String, Object> parsed = MiniJson.parseObject(json);
        assertEquals("vm-gcp-01", MiniJson.asString(parsed, "name", ""), "name");
        assertEquals(true, MiniJson.asBoolean(parsed, "ok", false), "ok");
        String back = MiniJson.stringify(parsed);
        if (!back.contains("\"usedPercent\":93.5")) {
            throw new AssertionError("Esperado usedPercent no JSON serializado: " + back);
        }
        System.out.println("  ✔ testMiniJsonRoundtrip");
    }

    private static void testDiskAlertEscalationAndRecovery() {
        AlertEvaluator eval = new AlertEvaluator();
        AlertRules rules = AlertRules.defaults(); // 75 warning, 85 critical, 92 emergency
        Instant t0 = Instant.parse("2026-11-29T01:00:00Z");

        // 1) Disco em 78% -> WARNING
        var r1 = eval.evaluateHeartbeat(makeVm(78.0, t0), rules, t0);
        assertEquals("warning", r1.vmStatus(), "status 78%");
        assertEquals(1, r1.newEvents().size(), "evento warning");
        assertEquals("warning", r1.newEvents().get(0).severity(), "sev warning");

        // 2) Disco continua 79% 2 min depois -> cooldown impede spam
        var r2 = eval.evaluateHeartbeat(makeVm(79.0, t0.plusSeconds(120)), rules, t0.plusSeconds(120));
        assertEquals("warning", r2.vmStatus(), "status 79%");
        assertEquals(0, r2.newEvents().size(), "cooldown ativo");

        // 3) Disco sobe para 94% -> escala IMEDIATAMENTE para EMERGENCY mesmo no cooldown!
        var r3 = eval.evaluateHeartbeat(makeVm(94.0, t0.plusSeconds(180)), rules, t0.plusSeconds(180));
        assertEquals("emergency", r3.vmStatus(), "status 94%");
        assertEquals(1, r3.newEvents().size(), "escalonamento imediato");
        assertEquals("emergency", r3.newEvents().get(0).severity(), "sev emergency");

        // 4) Disco limpo para 45% -> envia evento RESOLVED
        var r4 = eval.evaluateHeartbeat(makeVm(45.0, t0.plusSeconds(300)), rules, t0.plusSeconds(300));
        assertEquals("healthy", r4.vmStatus(), "status normalizado");
        assertEquals(1, r4.newEvents().size(), "evento resolved");
        assertEquals("resolved", r4.newEvents().get(0).severity(), "sev resolved");

        System.out.println("  ✔ testDiskAlertEscalationAndRecovery");
    }

    private static void testOfflineDetection() {
        AlertEvaluator eval = new AlertEvaluator();
        AlertRules rules = AlertRules.defaults(); // timeout 3 min
        Instant t0 = Instant.parse("2026-11-29T01:00:00Z");
        VmSnapshot vm = makeVm(40.0, t0);

        Optional<AlertEvent> early = eval.evaluateOffline(vm, rules, t0.plusSeconds(60));
        assertEquals(false, early.isPresent(), "não deve alertar com 1 min");

        Optional<AlertEvent> late = eval.evaluateOffline(vm, rules, t0.plusSeconds(240));
        assertEquals(true, late.isPresent(), "deve alertar após 4 min sem heartbeat");
        assertEquals("offline", late.get().metric(), "métrica offline");

        System.out.println("  ✔ testOfflineDetection");
    }

    private static VmSnapshot makeVm(double diskPct, Instant at) {
        return new VmSnapshot(
                "vm-1", "gcp-prod", "gcp", "proj-1", "southamerica-east1-b", "10.0.0.2", "Ubuntu",
                20.0, 8.0, 3.0, 37.5, 3600,
                List.of(new DiskPartition("/", "/dev/sda1", 50.0, 50.0 * diskPct / 100.0, 50.0 * (100 - diskPct) / 100.0, diskPct)),
                List.of(new TopConsumer("/var/log", 4200)),
                diskPct, "healthy", at.toString()
        );
    }

    private static void assertEquals(Object expected, Object actual, String label) {
        if (!expected.equals(actual)) {
            throw new AssertionError(label + ": esperado " + expected + ", obtido " + actual);
        }
    }
}
