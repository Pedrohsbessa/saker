FROM golang:1.27.4-alpine AS builder
WORKDIR /src
COPY main.go .
RUN go mod init kestrel-e2e-api && CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/multi-api .

FROM alpine:3.24
RUN adduser -D -H appuser
COPY --from=builder /out/multi-api /usr/local/bin/multi-api
USER appuser
EXPOSE 18080
ENTRYPOINT ["/usr/local/bin/multi-api"]
