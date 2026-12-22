# syntax=docker/dockerfile:1
FROM golang:1.23-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /redisdash .

FROM alpine:3.20
RUN adduser -D -u 10001 app
USER app
COPY --from=build /redisdash /redisdash
ENV LISTEN_ADDR=:8080
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/index.html >/dev/null || exit 1
ENTRYPOINT ["/redisdash"]
