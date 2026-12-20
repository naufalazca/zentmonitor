# backend

Go binary serving the REST API (`/api`), static UI, and polling engine.
Single process: HTTP server + poller + background jobs.

See [../ARCHITECTURE.md](../ARCHITECTURE.md) for the full codebase map
and conventions.

## Build / test / lint

Run from `backend/`:

```bash
go build ./... && go vet ./... && go test ./...
```

Config is loaded from `.env`/environment (see `config/config.go`).
