package com.paradise.monitor;

import com.paradise.monitor.engine.AlertEvaluator;
import com.paradise.monitor.model.MonitorModels.*;
import com.paradise.monitor.store.MonitorStore;
import com.paradise.monitor.util.MiniJson;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Stream;

public class MonitorEngineTest {
    public static void main(String[] args) throws Exception {
        testMiniJsonRoundtrip();
        testDiskAlertEscalationAndRecovery();
        testOfflineDetection();
        testNaNRejection();
        testNestingDepthLimit();
        testMalformedUnicodeAndStrictness();
        testHysteresisAndCooldownAfterResolve();
        testCpuSeverityAndResolved();
        testRulesValidation();
        testClearVmStateIsolation();
        testCorruptStateFileIsQuarantined();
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

    private static void testNaNRejection() {
        assertThrows(() -> MiniJson.parse("NaN"), "literal NaN");
        assertThrows(() -> MiniJson.parse("{\"v\":Infinity}"), "literal Infinity");
        assertThrows(() -> MiniJson.parse("{\"v\":-Infinity}"), "literal -Infinity");
        assertThrows(() -> MiniJson.parse("{\"v\":1e400}"), "overflow para Infinity");
        assertThrows(() -> MiniJson.asDouble(Map.of("v", "NaN"), "v", 0), "asDouble string NaN");
        assertThrows(() -> MiniJson.asDouble(Map.of("v", "Infinity"), "v", 0), "asDouble string Infinity");
        assertThrows(() -> MiniJson.asDouble(Map.of("v", Double.NaN), "v", 0), "asDouble Double.NaN");
        assertThrows(() -> MiniJson.stringify(Map.of("v", Double.NaN)), "stringify NaN");
        assertThrows(() -> MiniJson.stringify(List.of(Double.POSITIVE_INFINITY)), "stringify Infinity");
        assertThrows(() -> MiniJson.asInt(Map.of("v", 3_000_000_000L), "v", 0), "asInt overflow");
        assertThrows(() -> MiniJson.asLong(Map.of("v", 1e30), "v", 0), "asLong overflow");

        // AlertRules.toMap nunca produz valores não finitos
        AlertRules bad = new AlertRules(Double.NaN, 85, 92, 90, Double.POSITIVE_INFINITY, 3, 15);
        String json = MiniJson.stringify(bad.toMap());
        if (json.contains("NaN") || json.contains("Infinity")) {
            throw new AssertionError("toMap deveria sanitizar valores não finitos: " + json);
        }
        System.out.println("  ✔ testNaNRejection");
    }

    private static void testNestingDepthLimit() {
        MiniJson.parse("[".repeat(MiniJson.MAX_DEPTH) + "]".repeat(MiniJson.MAX_DEPTH)); // 64 níveis: ok
        assertThrows(() -> MiniJson.parse("[".repeat(MiniJson.MAX_DEPTH + 1) + "]".repeat(MiniJson.MAX_DEPTH + 1)),
                "65 níveis de array");
        StringBuilder deepObj = new StringBuilder();
        for (int i = 0; i < 65; i++) deepObj.append("{\"a\":");
        deepObj.append("1").append("}".repeat(65));
        assertThrows(() -> MiniJson.parse(deepObj.toString()), "65 níveis de objeto");
        // Entrada enorme não pode causar StackOverflowError
        assertThrows(() -> MiniJson.parse("[".repeat(200_000)), "200k colchetes");
        System.out.println("  ✔ testNestingDepthLimit");
    }

    private static void testMalformedUnicodeAndStrictness() {
        assertEquals("é", MiniJson.parse("\"\\u00e9\""), "\\u válido");
        assertEquals("é", MiniJson.parse("\"\\u00E9\""), "\\u maiúsculo válido");
        assertThrows(() -> MiniJson.parse("\"\\u12\""), "\\u com 2 dígitos");
        assertThrows(() -> MiniJson.parse("\"\\u12G4\""), "\\u com dígito não-hex");
        assertThrows(() -> MiniJson.parse("\"\\u+123\""), "\\u com sinal");
        assertThrows(() -> MiniJson.parse("\"\\u-123\""), "\\u com sinal negativo");
        assertThrows(() -> MiniJson.parse("\"a\nb\""), "caractere de controle cru");
        assertThrows(() -> MiniJson.parse("01"), "zero à esquerda");
        assertThrows(() -> MiniJson.parse("-01"), "zero à esquerda negativo");
        assertThrows(() -> MiniJson.parse(".5"), "número começando com ponto");
        assertThrows(() -> MiniJson.parse("1."), "número terminando com ponto");
        assertThrows(() -> MiniJson.parse("1e"), "expoente vazio");
        assertThrows(() -> MiniJson.parse("-"), "só sinal");
        assertThrows(() -> MiniJson.parse("\u0661"), "dígito não-ASCII");
        assertEquals(0L, MiniJson.parse("0"), "zero");
        assertEquals(-0.5, MiniJson.parse("-0.5"), "-0.5");
        assertEquals(1500.0, MiniJson.parse("1.5e3"), "expoente");
        System.out.println("  ✔ testMalformedUnicodeAndStrictness");
    }

    private static void testHysteresisAndCooldownAfterResolve() {
        AlertEvaluator eval = new AlertEvaluator();
        AlertRules rules = AlertRules.defaults(); // warning 75, cooldown 15 min
        Instant t0 = Instant.parse("2026-11-29T01:00:00Z");

        var r1 = eval.evaluateHeartbeat(makeVm(76.0, t0), rules, t0);
        assertEquals(1, r1.newEvents().size(), "warning disparado");

        // 73% está abaixo do limite mas dentro da banda de histerese (75 - 3 = 72): não resolve
        var r2 = eval.evaluateHeartbeat(makeVm(73.0, t0.plusSeconds(60)), rules, t0.plusSeconds(60));
        assertEquals(0, r2.newEvents().size(), "sem resolved dentro da histerese");

        // 71% < 72: resolve
        var r3 = eval.evaluateHeartbeat(makeVm(71.0, t0.plusSeconds(120)), rules, t0.plusSeconds(120));
        assertEquals(1, r3.newEvents().size(), "resolved abaixo da histerese");
        assertEquals("resolved", r3.newEvents().get(0).severity(), "sev resolved");

        // Re-disparo rápido (3 min após o último envio): cooldown ainda vale
        var r4 = eval.evaluateHeartbeat(makeVm(76.0, t0.plusSeconds(180)), rules, t0.plusSeconds(180));
        assertEquals("warning", r4.vmStatus(), "status warning no re-disparo");
        assertEquals(0, r4.newEvents().size(), "cooldown mantido após resolve");

        // Escalonamento para severidade maior ignora o cooldown
        var r5 = eval.evaluateHeartbeat(makeVm(86.0, t0.plusSeconds(200)), rules, t0.plusSeconds(200));
        assertEquals(1, r5.newEvents().size(), "escalonamento após resolve");
        assertEquals("critical", r5.newEvents().get(0).severity(), "sev critical");

        // Após o cooldown, um novo warning volta a notificar
        var r6 = eval.evaluateHeartbeat(makeVm(71.0, t0.plusSeconds(260)), rules, t0.plusSeconds(260));
        assertEquals(1, r6.newEvents().size(), "resolved do critical");
        var r7 = eval.evaluateHeartbeat(makeVm(76.0, t0.plusSeconds(200 + 16 * 60)), rules, t0.plusSeconds(200 + 16 * 60));
        assertEquals(1, r7.newEvents().size(), "novo warning após cooldown");
        System.out.println("  ✔ testHysteresisAndCooldownAfterResolve");
    }

    private static void testCpuSeverityAndResolved() {
        AlertEvaluator eval = new AlertEvaluator();
        AlertRules rules = AlertRules.defaults(); // cpu 95
        Instant t0 = Instant.parse("2026-11-29T01:00:00Z");
        var r1 = eval.evaluateHeartbeat(makeVm(40.0, 97.0, t0), rules, t0);
        assertEquals(1, r1.newEvents().size(), "alerta de CPU");
        assertEquals("cpu", r1.newEvents().get(0).metric(), "métrica cpu");
        assertEquals("critical", r1.newEvents().get(0).severity(), "CPU usa severidade critical");
        assertEquals("critical", r1.vmStatus(), "status critical por CPU");

        var r2 = eval.evaluateHeartbeat(makeVm(40.0, 93.0, t0.plusSeconds(30)), rules, t0.plusSeconds(30));
        assertEquals(0, r2.newEvents().size(), "CPU dentro da histerese");
        var r3 = eval.evaluateHeartbeat(makeVm(40.0, 50.0, t0.plusSeconds(60)), rules, t0.plusSeconds(60));
        assertEquals(1, r3.newEvents().size(), "CPU resolved");
        assertEquals("resolved", r3.newEvents().get(0).severity(), "sev resolved CPU");
        System.out.println("  ✔ testCpuSeverityAndResolved");
    }

    private static void testRulesValidation() {
        assertEquals(true, AlertRules.defaults().validationError() == null, "padrões válidos");
        assertInvalid(new AlertRules(85, 85, 92, 90, 95, 3, 15), "warning == critical");
        assertInvalid(new AlertRules(75, 93, 92, 90, 95, 3, 15), "critical > emergency");
        assertInvalid(new AlertRules(-1, 85, 92, 90, 95, 3, 15), "warning negativo");
        assertInvalid(new AlertRules(75, 85, 101, 90, 95, 3, 15), "emergency > 100");
        assertInvalid(new AlertRules(75, 85, 92, 0, 95, 3, 15), "memória 0");
        assertInvalid(new AlertRules(75, 85, 92, 90, 100.5, 3, 15), "cpu > 100");
        assertInvalid(new AlertRules(75, 85, 92, 90, 95, 0, 15), "offline 0");
        assertInvalid(new AlertRules(75, 85, 92, 90, 95, 1441, 15), "offline > 1440");
        assertInvalid(new AlertRules(75, 85, 92, 90, 95, 3, 0), "cooldown 0");
        assertInvalid(new AlertRules(75, 85, 92, 90, 95, 3, 1441), "cooldown > 1440");
        assertInvalid(new AlertRules(Double.NaN, 85, 92, 90, 95, 3, 15), "NaN");
        assertEquals(true, new AlertRules(0, 50, 100, 1, 1, 1, 1440).validationError() == null, "limites extremos válidos");
        System.out.println("  ✔ testRulesValidation");
    }

    private static void testClearVmStateIsolation() {
        AlertEvaluator eval = new AlertEvaluator();
        AlertRules rules = AlertRules.defaults();
        Instant t0 = Instant.parse("2026-11-29T01:00:00Z");
        eval.evaluateHeartbeat(makeVm("a", 80.0, 20.0, t0), rules, t0);
        eval.evaluateHeartbeat(makeVm("a:b", 80.0, 20.0, t0), rules, t0);
        eval.clearVmState("a");
        // "a:b" deve manter o estado (cooldown ativo => nenhum novo evento)
        var r = eval.evaluateHeartbeat(makeVm("a:b", 81.0, 20.0, t0.plusSeconds(60)), rules, t0.plusSeconds(60));
        assertEquals(0, r.newEvents().size(), "estado de outra VM preservado");
        // "a" foi limpa => novo evento
        var r2 = eval.evaluateHeartbeat(makeVm("a", 81.0, 20.0, t0.plusSeconds(60)), rules, t0.plusSeconds(60));
        assertEquals(1, r2.newEvents().size(), "estado da VM limpa");
        System.out.println("  ✔ testClearVmStateIsolation");
    }

    private static void testCorruptStateFileIsQuarantined() throws Exception {
        Path dir = Files.createTempDirectory("paradise-test");
        Path file = dir.resolve("state.json");
        Files.writeString(file, "{\"rules\": {\"diskWarningPercent\": NaN", StandardCharsets.UTF_8);
        MonitorStore store = new MonitorStore(file);
        try {
            assertEquals(false, Files.exists(file), "arquivo corrompido renomeado");
            try (Stream<Path> s = Files.list(dir)) {
                long count = s.filter(p -> p.getFileName().toString().startsWith("state.json.corrupt-")).count();
                assertEquals(1L, count, "cópia .corrupt-<timestamp>");
            }
            assertEquals(0, store.listVms().size(), "estado vazio");
            store.setRules(AlertRules.defaults());
            store.flush();
            assertEquals(true, Files.exists(file), "flush grava o arquivo");
            MiniJson.parseObject(Files.readString(file, StandardCharsets.UTF_8));
        } finally {
            store.close();
            try (Stream<Path> s = Files.list(dir)) {
                for (Path p : s.toList()) Files.deleteIfExists(p);
            }
            Files.deleteIfExists(dir);
        }
        System.out.println("  ✔ testCorruptStateFileIsQuarantined");
    }

    private static void assertInvalid(AlertRules rules, String label) {
        if (rules.validationError() == null) {
            throw new AssertionError(label + ": regras deveriam ser inválidas");
        }
    }

    private static void assertThrows(Runnable r, String label) {
        try {
            r.run();
        } catch (IllegalArgumentException expected) {
            return;
        } catch (Throwable t) {
            throw new AssertionError(label + ": esperado IllegalArgumentException, obtido " + t);
        }
        throw new AssertionError(label + ": esperado IllegalArgumentException, nada foi lançado");
    }

    private static VmSnapshot makeVm(double diskPct, Instant at) {
        return makeVm("vm-1", diskPct, 20.0, at);
    }

    private static VmSnapshot makeVm(double diskPct, double cpuPct, Instant at) {
        return makeVm("vm-1", diskPct, cpuPct, at);
    }

    private static VmSnapshot makeVm(String id, double diskPct, double cpuPct, Instant at) {
        return new VmSnapshot(
                id, "gcp-prod", "gcp", "proj-1", "southamerica-east1-b", "10.0.0.2", "Ubuntu",
                cpuPct, 8.0, 3.0, 37.5, 3600,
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
