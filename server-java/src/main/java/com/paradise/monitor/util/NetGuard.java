package com.paradise.monitor.util;

import java.net.Inet4Address;
import java.net.Inet6Address;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/**
 * Proteções de rede (anti-SSRF): identifica endereços internos/privados e resolve DNS com timeout.
 */
public final class NetGuard {
    private NetGuard() {}

    /**
     * Retorna true se o endereço for loopback, privado (site-local / ULA fc00::/7), link-local
     * (inclui 169.254.169.254 - metadata da nuvem), any-local, multicast, CGNAT ou reservado.
     */
    public static boolean isBlockedAddress(InetAddress addr) {
        if (addr == null) return true;
        if (addr.isLoopbackAddress() || addr.isSiteLocalAddress() || addr.isLinkLocalAddress()
                || addr.isAnyLocalAddress() || addr.isMulticastAddress()) {
            return true;
        }
        byte[] b = addr.getAddress();
        if (addr instanceof Inet4Address) {
            return isBlockedV4(b);
        }
        if (addr instanceof Inet6Address) {
            int b0 = b[0] & 0xff;
            // fc00::/7 (ULA, inclui fd00::/8)
            if ((b0 & 0xfe) == 0xfc) return true;
            // fec0::/10 (site-local legado) já coberto por isSiteLocalAddress
            // ::ffff:a.b.c.d (IPv4-mapped) e ::a.b.c.d (IPv4-compatible)
            boolean prefixZero = true;
            for (int i = 0; i < 10; i++) {
                if (b[i] != 0) { prefixZero = false; break; }
            }
            if (prefixZero && (((b[10] & 0xff) == 0xff && (b[11] & 0xff) == 0xff) || (b[10] == 0 && b[11] == 0))) {
                return isBlockedV4(new byte[]{b[12], b[13], b[14], b[15]});
            }
            // 64:ff9b::/96 (NAT64) com IPv4 embutido
            if (b0 == 0x00 && (b[1] & 0xff) == 0x64 && (b[2] & 0xff) == 0xff && (b[3] & 0xff) == 0x9b) {
                return isBlockedV4(new byte[]{b[12], b[13], b[14], b[15]});
            }
            // 2002::/16 (6to4) com IPv4 embutido
            if (b0 == 0x20 && (b[1] & 0xff) == 0x02) {
                return isBlockedV4(new byte[]{b[2], b[3], b[4], b[5]});
            }
        }
        return false;
    }

    private static boolean isBlockedV4(byte[] b) {
        int a0 = b[0] & 0xff;
        int a1 = b[1] & 0xff;
        if (a0 == 0) return true;                               // 0.0.0.0/8
        if (a0 == 10) return true;                              // 10/8
        if (a0 == 127) return true;                             // loopback
        if (a0 == 169 && a1 == 254) return true;                // link-local / 169.254.169.254
        if (a0 == 172 && a1 >= 16 && a1 <= 31) return true;     // 172.16/12
        if (a0 == 192 && a1 == 168) return true;                // 192.168/16
        if (a0 == 100 && a1 >= 64 && a1 <= 127) return true;    // CGNAT 100.64/10
        if (a0 == 192 && a1 == 0 && (b[2] & 0xff) == 0) return true; // 192.0.0/24
        if (a0 == 198 && (a1 == 18 || a1 == 19)) return true;  // benchmark 198.18/15
        if (a0 >= 224) return true;                             // multicast / reservado / broadcast
        return false;
    }

    /**
     * Resolve DNS com timeout (a resolução do JDK é bloqueante e não aceita timeout nativo).
     */
    public static InetAddress[] resolve(String host, long timeoutMs) throws UnknownHostException {
        CompletableFuture<InetAddress[]> future = new CompletableFuture<>();
        Thread.ofVirtual().start(() -> {
            try {
                future.complete(InetAddress.getAllByName(host));
            } catch (Throwable t) {
                future.completeExceptionally(t);
            }
        });
        try {
            return future.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            throw new UnknownHostException("Timeout ao resolver DNS de " + host);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new UnknownHostException("Resolução DNS interrompida");
        } catch (ExecutionException e) {
            throw new UnknownHostException("Não foi possível resolver o host " + host);
        }
    }
}
