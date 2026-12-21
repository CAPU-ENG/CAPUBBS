# CAPUBBS game platform: one container serving /games (frontend, API, WebSocket).
# Build from this directory:  docker compose build

ARG NODE_IMAGE=node:22-alpine
ARG GO_IMAGE=golang:1.26-alpine
ARG RUNTIME_IMAGE=alpine:3.22

FROM ${NODE_IMAGE} AS web
ARG NPM_REGISTRY=https://registry.npmmirror.com
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund --registry="${NPM_REGISTRY}"
COPY web/ ./
RUN npm run build

FROM ${GO_IMAGE} AS server
ARG GOPROXY=https://goproxy.cn,direct
ENV GOPROXY=${GOPROXY} CGO_ENABLED=0
WORKDIR /src/server
COPY server/go.mod server/go.sum ./
RUN go mod download
COPY server/ ./
RUN go test ./... && go build -trimpath -ldflags="-s -w" -o /out/games ./cmd/games

FROM ${RUNTIME_IMAGE}
# Alpine already ships a 'games' account (uid 35); run as a dedicated one.
RUN apk add --no-cache ca-certificates tzdata && adduser -D -H -u 10001 gamesvc
WORKDIR /app
COPY --from=server /out/games /app/games
COPY --from=web /src/web/dist /app/web
ENV GAMES_ADDR=:8090 GAMES_WEB_DIR=/app/web TZ=Asia/Shanghai
USER gamesvc
EXPOSE 8090
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8090/healthz || exit 1
ENTRYPOINT ["/app/games"]
