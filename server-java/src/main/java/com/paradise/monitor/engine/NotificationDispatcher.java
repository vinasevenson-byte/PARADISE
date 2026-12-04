package com.paradise.monitor.engine;

import com.paradise.monitor.model.MonitorModels.AlertEvent;
import com.paradise.monitor.model.MonitorModels.NotificationChannel;
import com.paradise.monitor.util.MiniJson;
import com.paradise.monitor.util.NetGuard;

import java.net.InetAddress;
import java.net.URI;
import java.net.URISyntaxException;
import java.net.UnknownHostException;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Envia alertas reais para Discord, Telegram, Slack e Webhooks HTTP customizados usando Java HttpClient.
 * <p>
 * Proteção anti-SSRF: somente URLs https cujo host resolva exclusivamente para endereços públicos
 * (bloqueia loopback, redes privadas, link-local/metadata 169.254.169.254, ULA fc00::/7, multicast etc.).
 * Redirecionamentos não são seguidos e o corpo da resposta remota nunca é retornado nem logado.
 */
public class NotificationDispatcher {
    public static final int MAX_MESSAGE_CHARS = 1900;
    private static final Pattern TELEGRAM_TOKEN = Pattern.compile("^[0-9]{1,20}:[A-Za-z0-9_-]{20,100}$");
    private static final Pattern TELEGRAM_CHAT_ID = Pattern.compile("^(-?[0-9]{1,20}|@[A-Za-z0-9_]{4,64})$");
    private static final long DNS_TIMEOUT_MS = 3000;

    private final HttpClient httpClient;

    public NotificationDispatcher() {
        this.httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofSeconds(8))
                .followRedirects(HttpClient.Redirect.NEVER)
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

        String title = emoji + " [PARADISE] " + event.severity().toUpperCase(Locale.ROOT) + " — " + event.vmName();
        String bodyText = truncate(title + "\n" + event.message()
                + (event.details() != null && !event.details().isBlank() ? "\n" + event.details() : ""));

        return switch (channel.type().toLowerCase(Locale.ROOT)) {
            case "discord" -> {
                Map<String, Object> payload = new LinkedHashMap<>();
                payload.put("content", bodyText);
                payload.put("allowed_mentions", Map.of("parse", List.of()));
                yield postJson(channel.webhookUrl(), payload);
            }
            case "slack" -> postJson(channel.webhookUrl(), Map.of("text", escapeSlack(bodyText)));
            case "telegram" -> {
                String token = channel.telegramBotToken() == null ? "" : channel.telegramBotToken().trim();
                if (!TELEGRAM_TOKEN.matcher(token).matches()) {
                    throw new IllegalArgumentException("Token do bot Telegram inválido.");
                }
                String url = "https://api.telegram.org/bot" + token + "/sendMessage";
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

    /** Trunca a mensagem para no máximo {@value #MAX_MESSAGE_CHARS} caracteres. */
    public static String truncate(String text) {
        if (text == null) return "";
        if (text.length() <= MAX_MESSAGE_CHARS) return text;
        int end = MAX_MESSAGE_CHARS - 1;
        if (Character.isHighSurrogate(text.charAt(end - 1))) end--;
        return text.substring(0, end) + "…";
    }

    /** Escapa os caracteres de controle do formato mrkdwn do Slack. */
    public static String escapeSlack(String text) {
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }

    public static boolean isValidTelegramToken(String token) {
        return token != null && TELEGRAM_TOKEN.matcher(token.trim()).matches();
    }

    public static boolean isValidTelegramChatId(String chatId) {
        return chatId != null && TELEGRAM_CHAT_ID.matcher(chatId.trim()).matches();
    }

    /**
     * Valida uma URL de webhook contra SSRF: exige https, host presente, sem credenciais embutidas,
     * e todos os IPs resolvidos devem ser públicos.
     *
     * @throws IllegalArgumentException com mensagem pt-BR se a URL não for permitida.
     */
    public static URI validateWebhookUrl(String url) {
        if (url == null || url.isBlank()) {
            throw new IllegalArgumentException("URL de webhook vazia.");
        }
        if (url.length() > 2048) {
            throw new IllegalArgumentException("URL de webhook longa demais.");
        }
        URI uri;
        try {
            uri = new URI(url.trim());
        } catch (URISyntaxException e) {
            throw new IllegalArgumentException("URL de webhook inválida.");
        }
        if (!"https".equalsIgnoreCase(uri.getScheme())) {
            throw new IllegalArgumentException("Somente URLs https são permitidas para webhooks.");
        }
        String host = uri.getHost();
        if (host == null || host.isBlank()) {
            throw new IllegalArgumentException("URL de webhook sem host válido.");
        }
        if (uri.getRawUserInfo() != null) {
            throw new IllegalArgumentException("URL de webhook não pode conter credenciais.");
        }
        if (host.startsWith("[") && host.endsWith("]")) {
            host = host.substring(1, host.length() - 1);
        }
        InetAddress[] addrs;
        try {
            addrs = NetGuard.resolve(host, DNS_TIMEOUT_MS);
        } catch (UnknownHostException e) {
            throw new IllegalArgumentException("Não foi possível resolver o host do webhook.");
        }
        if (addrs.length == 0) {
            throw new IllegalArgumentException("Não foi possível resolver o host do webhook.");
        }
        for (InetAddress a : addrs) {
            if (NetGuard.isBlockedAddress(a)) {
                throw new IllegalArgumentException("Destino do webhook bloqueado: endereços internos/privados não são permitidos.");
            }
        }
        return uri;
    }

    private String postJson(String url, Map<String, Object> payload) throws Exception {
        URI uri = validateWebhookUrl(url);
        String json = MiniJson.stringify(payload);
        HttpRequest req = HttpRequest.newBuilder()
                .uri(uri)
                .timeout(Duration.ofSeconds(10))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json))
                .build();

        // Corpo da resposta é descartado: nunca retornamos nem logamos conteúdo remoto.
        HttpResponse<Void> res = httpClient.send(req, HttpResponse.BodyHandlers.discarding());
        if (res.statusCode() < 200 || res.statusCode() >= 300) {
            throw new RuntimeException("HTTP " + res.statusCode());
        }
        return "HTTP " + res.statusCode();
    }
}
