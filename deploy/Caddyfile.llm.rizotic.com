# RizoticLLM on https://llm.rizotic.com
#
# Add this block to the server's existing Caddy config (the multi-project
# Caddy that already serves gate.rizotic.com), then reload Caddy:
#   caddy reload --config /etc/caddy/Caddyfile        # host install
#   docker exec <caddy-container> caddy reload --config /etc/caddy/Caddyfile
# Caddy obtains and renews the Let's Encrypt certificate automatically.
#
# Upstream: use 127.0.0.1:8082 when Caddy runs on the host; if Caddy runs in
# Docker, use host.docker.internal:8082 (with extra_hosts host-gateway) or put
# both containers on one network and use rizoticllm:3005.

llm.rizotic.com {
	encode zstd gzip

	reverse_proxy 127.0.0.1:8082 {
		# Long-running streamed completions (SSE): flush immediately and never
		# time out mid-answer.
		flush_interval -1
		transport http {
			read_timeout 0
			write_timeout 0
		}
	}

	header {
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
}
