#!/bin/sh
set -e
mkdir -p /tmp/client_body /tmp/proxy /tmp/fastcgi /tmp/uwsgi /tmp/scgi

LISTEN_PORT="${PORT:-8080}"
UPSTREAM="${API_UPSTREAM:-http://api:8787}"

case "$LISTEN_PORT" in
  ''|*[!0-9]*)
    echo "Invalid PORT: $LISTEN_PORT" >&2
    exit 1
    ;;
esac

case "$UPSTREAM" in
  http://*|https://*) ;;
  *)
    echo "Invalid API_UPSTREAM: $UPSTREAM" >&2
    exit 1
    ;;
esac

if [ -n "${NGINX_RESOLVER:-}" ]; then
  RESOLVER="$NGINX_RESOLVER"
else
  NS=$(awk '/^nameserver[[:space:]]+/ {
    ip = $2
    if (ip ~ /:/) ip = "[" ip "]"
    out = (out == "" ? ip : out " " ip)
  } END { print out }' /etc/resolv.conf 2>/dev/null || true)
  if [ -z "$NS" ]; then
    NS="127.0.0.11"
  fi
  case "${NGINX_RESOLVER_IPV6:-}" in
    on) RESOLVER="$NS valid=10s" ;;
    off) RESOLVER="$NS valid=10s ipv6=off" ;;
    *)
      if [ -n "${RAILWAY_ENVIRONMENT:-}" ]; then
        RESOLVER="$NS valid=10s"
      else
        RESOLVER="$NS valid=10s ipv6=off"
      fi
      ;;
  esac
fi

LISTEN_LINE="listen ${LISTEN_PORT};"
if [ -n "${RAILWAY_ENVIRONMENT:-}" ] && [ -r /proc/net/if_inet6 ]; then
  LISTEN_LINE="listen ${LISTEN_PORT}; listen [::]:${LISTEN_PORT};"
fi

esc_sed() {
  printf '%s' "$1" | sed 's/[\\&|]/\\&/g'
}

LISTEN_ESC=$(esc_sed "$LISTEN_LINE")
RESOLVER_ESC=$(esc_sed "$RESOLVER")
UPSTREAM_ESC=$(esc_sed "$UPSTREAM")

sed \
  -e "s|listen 8080;|${LISTEN_ESC}|" \
  -e "s|resolver 127.0.0.11 valid=10s ipv6=off;|resolver ${RESOLVER_ESC};|" \
  -e "s|set \$api_upstream http://api:8787;|set \$api_upstream ${UPSTREAM_ESC};|" \
  /etc/nginx/nginx.conf > /tmp/nginx.conf

exec nginx -c /tmp/nginx.conf -g "daemon off;"
