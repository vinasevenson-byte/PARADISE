FROM eclipse-temurin:21-jdk-alpine AS build
WORKDIR /app
COPY src ./src
RUN mkdir -p build/classes && \
    find src/main/java -name "*.java" > sources.txt && \
    javac -encoding UTF-8 -d build/classes @sources.txt

FROM eclipse-temurin:21-jre-alpine
WORKDIR /app
COPY --from=build /app/build/classes ./classes
ENV PORT=8085
EXPOSE 8085
CMD ["java", "-cp", "classes", "com.paradise.monitor.ParadiseMonitorApp"]
