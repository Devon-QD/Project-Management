# Unit-test runner: Node 22 + Temurin 21 JRE (MPXJ schedule-convert tests).
# Used by scripts/test-docker.sh; the repo is mounted at /app, nothing is copied.
FROM node:22-bookworm
COPY --from=eclipse-temurin:21-jre /opt/java/openjdk /opt/java/openjdk
ENV JAVA_HOME=/opt/java/openjdk \
    PATH=/opt/java/openjdk/bin:$PATH \
    NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
