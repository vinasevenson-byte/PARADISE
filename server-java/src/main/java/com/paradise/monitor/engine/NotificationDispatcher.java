package com.paradise.monitor.engine;

import com.paradise.monitor.model.MonitorModels.AlertEvent;
import com.paradise.monitor.model.MonitorModels.NotificationChannel;
import com.paradise.monitor.util.MiniJson;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Envia alertas reais para Discord, Telegram, Slack e Webhooks HTTP customizados usando Java HttpClient.
 */
public class NotificationDispatcher {
    private final HttpClient httpClient;

    public NotificationDispatcher() {
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(8))
                .build();
    }

    public void dispatchAll(AlertEvent event, List<NotificationChannel> channels) {
        for (NotificationChannel ch : channels) {
            if (!ch.enabled()) continue;
            try {
                sendToChannel(event, ch);
            } catch (Exception e) {
                System.err.println("[PARADISE-ALERT] Erro ao enviar para canal '" + ch.name() + "': " + e.getMessage());
            }
        }
    }

    public String sendToChannel(AlertEvent event, NotificationChannel channel) throws Exception {
        String emoji = switch (event.severity()) {
            case "emergency" -> "🚨";
            case "critical" -> "🔴";
            case "warning" -> "⚠️";
            case "resolved" -> "✅";
            default -> "ℹ️";
        };

        String title = emoji + " [PARADISE] " + event.severity().toUpperCase() + " — " + event.vmName();
        String bodyText = title + "\n" + event.message()
                + (event.details() != null && !event.details().isBlank() ? "\n" + event.details() : "");

        return switch (channel.type().toLowerCase()) {
            case "discord" -> postJson(channel.webhookUrl(), Map.of("content", bodyText));
            case "slack" -> postJson(channel.webhookUrl(), Map.of("text", bodyText));
            case "telegram" -> {
                String url = "https://api.telegram.org/bot" + channel.telegramBotToken() + "/sendMessage";
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("chat_id", channel.telegramChatId());
                payload.put("text", bodyText);
                yield postJson(url, payload);
            }
            default -> {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("source", "paradise-monitor");
                payload.put("title", title);
                payload.put("text", bodyText);
                payload.put("event", event.toMap());
                yield postJson(channel.webhookUrl(), payload);
            }
        };
    }

    private String postJson(String url, Map<String, Object> payload) throws Exception {
        if (url == null || url.isBlank()) {
            throw new IllegalArgumentException("URL de webhook vazia.");
        }
        String json = MiniJson.stringify(payload);
        HttpRequest req = HttpRequest.newBuilder()
                .uri(URI.create(url))
                .timeout(Duration.ofSeconds(10))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build();

        HttpResponse<String> res = httpClient.send(req, HttpResponse.BodyHandlers.ofString());
        if (res.statusCode() < 200 || res.statusCode() >= 300) {
            throw new RuntimeException("HTTP " + res.statusCode() + ": " + res.body());
        }
        return "HTTP " + res.statusCode();
    }
}
