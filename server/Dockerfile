# syntax=docker/dockerfile:1
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS build
ARG TARGETOS
ARG TARGETARCH
ARG TARGETVARIANT
ARG APP_VERSION=dev
WORKDIR /src
COPY go.mod *.go ./
RUN --mount=type=cache,target=/root/.cache/go-build set -eu; \
    if [ "$TARGETARCH" = arm ]; then variant="${TARGETVARIANT:-v7}"; export GOARM="${variant#v}"; fi; \
    CGO_ENABLED=0 GOOS="$TARGETOS" GOARCH="$TARGETARCH" go build -p 2 -trimpath -ldflags="-X main.applicationVersion=$APP_VERSION" -o /out/obsidian-library .

FROM alpine:3.23
RUN apk add --no-cache poppler-utils font-dejavu
COPY --from=build /out/obsidian-library /obsidian-library
USER 10001:10001
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD body=$(wget -qO- -T 4 http://127.0.0.1:8091/health) && printf '%s' "$body" | grep -Eq '"catalogReady"[[:space:]]*:[[:space:]]*true'
ENTRYPOINT ["/obsidian-library"]
