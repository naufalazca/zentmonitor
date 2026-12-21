# syntax=docker/dockerfile:1
# Build context = repo root (see docker-compose.yml).

# --- frontend: static export, baked into the same image ---
FROM node:22-alpine AS frontend-build
WORKDIR /src/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci
COPY frontend/ ./
# Empty value => same-origin relative API calls (/api/...). Inlined at build time.
ARG NEXT_PUBLIC_API_BASE_URL=""
ENV NEXT_PUBLIC_API_BASE_URL=${NEXT_PUBLIC_API_BASE_URL}
RUN --mount=type=cache,target=/src/frontend/.next/cache npm run build

# --- backend ---
FROM golang:1.26-bookworm AS build
WORKDIR /src/backend
COPY backend/go.mod backend/go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download
COPY backend/ ./
RUN --mount=type=cache,target=/go/pkg/mod --mount=type=cache,target=/root/.cache/go-build CGO_ENABLED=0 go build -o /out/zentmonitor .

FROM debian:bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates python3 mtr-tiny \
    && rm -rf /var/lib/apt/lists/*
COPY --from=build /out/zentmonitor /usr/local/bin/zentmonitor
COPY --from=build /src/backend/scripts /scripts
COPY --from=frontend-build /src/frontend/out /app/web
ENV PYTHON_BIN=python3
ENV WEB_DIR=/app/web
EXPOSE 8080 2055/udp
ENTRYPOINT ["/usr/local/bin/zentmonitor"]
