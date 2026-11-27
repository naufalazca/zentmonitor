# syntax=docker/dockerfile:1
# Build context = repo root (see docker-compose.yml).
FROM golang:1.26-bookworm AS build
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN go mod download
COPY backend/ ./
RUN CGO_ENABLED=0 go build -o /out/zentmonitor .

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/zentmonitor /usr/local/bin/zentmonitor
COPY --from=build /src/backend/scripts /scripts
ENV PYTHON_BIN=python3
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/zentmonitor"]
