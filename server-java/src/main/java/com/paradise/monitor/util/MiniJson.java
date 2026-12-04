package com.paradise.monitor.util;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Parser e Serializer JSON zero-dependency (RFC 8259, modo estrito) para o servidor Java do PARADISE.
 * <ul>
 *   <li>Profundidade máxima de aninhamento: {@value #MAX_DEPTH}</li>
 *   <li>Rejeita NaN/Infinity, zeros à esquerda, ".5", "1.", escapes \\u incompletos e caracteres de controle crus</li>
 * </ul>
 */
public final class MiniJson {
    public static final int MAX_DEPTH = 64;

    private MiniJson() {}

    public static Object parse(String input) {
        if (input == null || input.isBlank()) {
            throw new IllegalArgumentException("JSON vazio");
        }
        Parser p = new Parser(input);
        Object value = p.parseValue();
        p.skipWs();
        if (p.pos != p.len) {
            throw new IllegalArgumentException("Caracteres extras no JSON na posição " + p.pos);
        }
        return value;
    }

    @SuppressWarnings("unchecked")
    public static Map<String, Object> parseObject(String input) {
        Object v = parse(input);
        if (v instanceof Map<?, ?>) {
            return (Map<String, Object>) v;
        }
        throw new IllegalArgumentException("Esperado objeto JSON");
    }

    public static String stringify(Object value) {
        StringBuilder sb = new StringBuilder();
        writeValue(sb, value, 0);
        return sb.toString();
    }

    private static void writeValue(StringBuilder sb, Object value, int depth) {
        if (depth > MAX_DEPTH) {
            throw new IllegalArgumentException("Estrutura JSON profunda demais para serializar");
        }
        if (value == null) {
            sb.append("null");
        } else if (value instanceof String s) {
            writeString(sb, s);
        } else if (value instanceof Double d) {
            if (!Double.isFinite(d)) throw new IllegalArgumentException("Número não finito (NaN/Infinity) não é JSON válido");
            sb.append(d);
        } else if (value instanceof Float f) {
            if (!Float.isFinite(f)) throw new IllegalArgumentException("Número não finito (NaN/Infinity) não é JSON válido");
            sb.append(f);
        } else if (value instanceof Number || value instanceof Boolean) {
            sb.append(value);
        } else if (value instanceof Map<?, ?> map) {
            sb.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!first) sb.append(',');
                first = false;
                writeString(sb, String.valueOf(entry.getKey()));
                sb.append(':');
                writeValue(sb, entry.getValue(), depth + 1);
            }
            sb.append('}');
        } else if (value instanceof Iterable<?> list) {
            sb.append('[');
            boolean first = true;
            for (Object item : list) {
                if (!first) sb.append(',');
                first = false;
                writeValue(sb, item, depth + 1);
            }
            sb.append(']');
        } else {
            writeString(sb, String.valueOf(value));
        }
    }

    private static void writeString(StringBuilder sb, String s) {
        sb.append('"');
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\b' -> sb.append("\\b");
                case '\f' -> sb.append("\\f");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20 || c == ' ' || c == ' ') {
                        sb.append(String.format("\\u%04x", (int) c));
                    } else {
                        sb.append(c);
                    }
                }
            }
        }
        sb.append('"');
    }

    public static String asString(Map<String, Object> m, String key, String def) {
        Object v = m.get(key);
        return v == null ? def : String.valueOf(v);
    }

    /** Lê um número finito. Lança IllegalArgumentException para NaN/Infinity ou texto não numérico. */
    public static double asDouble(Map<String, Object> m, String key, double def) {
        Object v = m.get(key);
        if (v == null) return def;
        double d;
        if (v instanceof Number n) {
            d = n.doubleValue();
        } else if (v instanceof String s) {
            try {
                d = Double.parseDouble(s.trim());
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException("Campo '" + key + "' não é um número válido");
            }
        } else {
            throw new IllegalArgumentException("Campo '" + key + "' deve ser numérico");
        }
        if (!Double.isFinite(d)) {
            throw new IllegalArgumentException("Campo '" + key + "' deve ser um número finito (NaN/Infinity não são aceitos)");
        }
        return d;
    }

    /** Lê um inteiro long. Rejeita valores não finitos ou fora do intervalo de long. */
    public static long asLong(Map<String, Object> m, String key, long def) {
        Object v = m.get(key);
        if (v == null) return def;
        if (v instanceof Long || v instanceof Integer || v instanceof Short || v instanceof Byte) {
            return ((Number) v).longValue();
        }
        if (v instanceof Number n) {
            double d = n.doubleValue();
            // Frações são truncadas (compatível com o comportamento anterior); NaN/Infinity/overflow são rejeitados.
            if (!Double.isFinite(d) || d < -9.2233720368547758E18 || d >= 9.2233720368547758E18) {
                throw new IllegalArgumentException("Campo '" + key + "' deve ser um inteiro válido");
            }
            return (long) d;
        }
        if (v instanceof String s) {
            try {
                return Long.parseLong(s.trim());
            } catch (NumberFormatException e) {
                throw new IllegalArgumentException("Campo '" + key + "' deve ser um inteiro válido");
            }
        }
        throw new IllegalArgumentException("Campo '" + key + "' deve ser um inteiro");
    }

    /** Lê um int com checagem de intervalo (sem overflow silencioso). */
    public static int asInt(Map<String, Object> m, String key, int def) {
        long l = asLong(m, key, def);
        if (l < Integer.MIN_VALUE || l > Integer.MAX_VALUE) {
            throw new IllegalArgumentException("Campo '" + key + "' fora do intervalo permitido");
        }
        return (int) l;
    }

    public static boolean asBoolean(Map<String, Object> m, String key, boolean def) {
        Object v = m.get(key);
        if (v instanceof Boolean b) return b;
        if (v instanceof String s) return Boolean.parseBoolean(s);
        return def;
    }

    private static final class Parser {
        final String s;
        final int len;
        int pos;
        int depth;

        Parser(String s) {
            this.s = s;
            this.len = s.length();
        }

        void skipWs() {
            while (pos < len) {
                char c = s.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\r' || c == '\n') pos++;
                else break;
            }
        }

        Object parseValue() {
            skipWs();
            if (pos >= len) throw new IllegalArgumentException("Fim inesperado do JSON");
            char c = s.charAt(pos);
            return switch (c) {
                case '{' -> parseObj();
                case '[' -> parseArr();
                case '"' -> parseStr();
                case 't' -> parseLiteral("true", Boolean.TRUE);
                case 'f' -> parseLiteral("false", Boolean.FALSE);
                case 'n' -> parseLiteral("null", null);
                default -> parseNum();
            };
        }

        Object parseLiteral(String lit, Object val) {
            if (!s.startsWith(lit, pos)) {
                throw new IllegalArgumentException("Esperado '" + lit + "' na posição " + pos);
            }
            pos += lit.length();
            return val;
        }

        void enter() {
            if (++depth > MAX_DEPTH) {
                throw new IllegalArgumentException("JSON excede a profundidade máxima de " + MAX_DEPTH + " níveis");
            }
        }

        Map<String, Object> parseObj() {
            enter();
            pos++; // '{'
            Map<String, Object> map = new LinkedHashMap<>();
            skipWs();
            if (pos < len && s.charAt(pos) == '}') {
                pos++;
                depth--;
                return map;
            }
            while (true) {
                skipWs();
                if (pos >= len || s.charAt(pos) != '"') {
                    throw new IllegalArgumentException("Chave esperada na posição " + pos);
                }
                String key = parseStr();
                skipWs();
                if (pos >= len || s.charAt(pos) != ':') {
                    throw new IllegalArgumentException("':' esperado na posição " + pos);
                }
                pos++;
                Object val = parseValue();
                map.put(key, val);
                skipWs();
                if (pos >= len) throw new IllegalArgumentException("Objeto JSON não fechado");
                char c = s.charAt(pos++);
                if (c == '}') {
                    depth--;
                    return map;
                }
                if (c != ',') throw new IllegalArgumentException("',' ou '}' esperado na posição " + (pos - 1));
            }
        }

        List<Object> parseArr() {
            enter();
            pos++; // '['
            List<Object> list = new ArrayList<>();
            skipWs();
            if (pos < len && s.charAt(pos) == ']') {
                pos++;
                depth--;
                return list;
            }
            while (true) {
                list.add(parseValue());
                skipWs();
                if (pos >= len) throw new IllegalArgumentException("Array JSON não fechado");
                char c = s.charAt(pos++);
                if (c == ']') {
                    depth--;
                    return list;
                }
                if (c != ',') throw new IllegalArgumentException("',' ou ']' esperado na posição " + (pos - 1));
            }
        }

        String parseStr() {
            pos++; // '"'
            StringBuilder sb = new StringBuilder();
            while (pos < len) {
                char c = s.charAt(pos++);
                if (c == '"') return sb.toString();
                if (c < 0x20) {
                    throw new IllegalArgumentException("Caractere de controle não escapado na posição " + (pos - 1));
                }
                if (c == '\\') {
                    if (pos >= len) throw new IllegalArgumentException("Escape incompleto");
                    char esc = s.charAt(pos++);
                    switch (esc) {
                        case '"' -> sb.append('"');
                        case '\\' -> sb.append('\\');
                        case '/' -> sb.append('/');
                        case 'b' -> sb.append('\b');
                        case 'f' -> sb.append('\f');
                        case 'n' -> sb.append('\n');
                        case 'r' -> sb.append('\r');
                        case 't' -> sb.append('\t');
                        case 'u' -> {
                            if (pos + 4 > len) throw new IllegalArgumentException("Escape \\u inválido na posição " + pos);
                            int code = 0;
                            for (int i = 0; i < 4; i++) {
                                int h = hexVal(s.charAt(pos + i));
                                if (h < 0) throw new IllegalArgumentException("Escape \\u inválido na posição " + pos);
                                code = (code << 4) | h;
                            }
                            sb.append((char) code);
                            pos += 4;
                        }
                        default -> throw new IllegalArgumentException("Escape desconhecido: \\" + esc);
                    }
                } else {
                    sb.append(c);
                }
            }
            throw new IllegalArgumentException("String não fechada");
        }

        static int hexVal(char c) {
            if (c >= '0' && c <= '9') return c - '0';
            if (c >= 'a' && c <= 'f') return c - 'a' + 10;
            if (c >= 'A' && c <= 'F') return c - 'A' + 10;
            return -1;
        }

        static boolean isDigit(char c) {
            return c >= '0' && c <= '9';
        }

        Number parseNum() {
            int start = pos;
            if (pos < len && s.charAt(pos) == '-') pos++;
            // Parte inteira: "0" ou [1-9][0-9]*
            if (pos >= len || !isDigit(s.charAt(pos))) {
                throw new IllegalArgumentException("Número inválido na posição " + start);
            }
            if (s.charAt(pos) == '0') {
                pos++;
                if (pos < len && isDigit(s.charAt(pos))) {
                    throw new IllegalArgumentException("Zeros à esquerda não são permitidos na posição " + start);
                }
            } else {
                while (pos < len && isDigit(s.charAt(pos))) pos++;
            }
            boolean isFloat = false;
            if (pos < len && s.charAt(pos) == '.') {
                isFloat = true;
                pos++;
                if (pos >= len || !isDigit(s.charAt(pos))) {
                    throw new IllegalArgumentException("Dígito esperado após '.' na posição " + pos);
                }
                while (pos < len && isDigit(s.charAt(pos))) pos++;
            }
            if (pos < len && (s.charAt(pos) == 'e' || s.charAt(pos) == 'E')) {
                isFloat = true;
                pos++;
                if (pos < len && (s.charAt(pos) == '+' || s.charAt(pos) == '-')) pos++;
                if (pos >= len || !isDigit(s.charAt(pos))) {
                    throw new IllegalArgumentException("Expoente inválido na posição " + pos);
                }
                while (pos < len && isDigit(s.charAt(pos))) pos++;
            }
            String token = s.substring(start, pos);
            if (!isFloat) {
                try {
                    return Long.parseLong(token);
                } catch (NumberFormatException ignored) {
                    // inteiro grande demais: cai para double
                }
            }
            double d = Double.parseDouble(token);
            if (!Double.isFinite(d)) {
                throw new IllegalArgumentException("Número fora do intervalo (não finito) na posição " + start);
            }
            return d;
        }
    }
}
