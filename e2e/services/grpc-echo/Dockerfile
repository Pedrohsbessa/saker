FROM golang:1.27.4-alpine AS builder
WORKDIR /src
COPY go.mod main.go ./
RUN go mod tidy && CGO_ENABLED=0 go build -ldflags="-s -w" -o /out/grpc-echo .

FROM alpine:3.24
RUN adduser -D -H appuser
COPY --from=builder /out/grpc-echo /usr/local/bin/grpc-echo
USER appuser
EXPOSE 19090
ENTRYPOINT ["/usr/local/bin/grpc-echo"]
