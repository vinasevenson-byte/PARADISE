FROM eclipse-temurin:21-jdk-alpine AS build
WORKDIR /app
COPY src ./src
RUN mkdir -p build/classes && \
    find src/main/java -name "*.java" > sources.txt && \
    javac -encoding UTF-8 -d build/classes @sources.txt

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app

# Usuário sem privilégios de root
RUN addgroup -S paradise && adduser -S -G paradise -h /app paradise && \
    mkdir -p /app/data && chown -R paradise:paradise /app/data && chmod 700 /app/data

COPY --from=build --chown=root:root /app/build/classes ./classes

# Estado persistido (regras, VMs, eventos e canais com segredos de webhook).
ENV PARADISE_DATA_FILE=/app/data/monitor-state.json
VOLUME /app/data

# OBRIGATÓRIO em container: defina PARADISE_API_KEY (ex.: docker run -e PARADISE_API_KEY=...).
# Sem a chave o servidor escuta apenas em 127.0.0.1 (padrão seguro) e fica INACESSÍVEL de fora
# do container; com a chave ele escuta em 0.0.0.0.
# Opcional: PARADISE_ALLOWED_ORIGINS (CORS, separado por vírgula) e
# PARADISE_ALLOW_PRIVATE_PING=true (permite /db/ping para IPs privados/loopback).
ENV PORT=8085
EXPOSE 8085

USER paradise
CMD ["java", "-cp", "classes", "com.paradise.monitor.ParadiseMonitorApp"]
