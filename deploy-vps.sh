#!/usr/bin/env bash
# INCONCHAT — deploy em VM Ubuntu (Oracle Always Free, Hetzner, qualquer uma).
# Uso na VM, dentro da pasta backend/:
#   chmod +x deploy-vps.sh && ./deploy-vps.sh
set -euo pipefail

cd "$(dirname "$0")"

if ! command -v docker >/dev/null 2>&1; then
  echo ">> instalando docker..."
  curl -fsSL https://get.docker.com | sh
  sudo usermod -aG docker "$USER" || true
fi

if [ ! -f .env.production ]; then
  cp .env.production.example .env.production
  echo ">> .env.production criado. EDITE APP_URL e CORS_ORIGIN antes de continuar."
  echo "   nano .env.production"
  exit 1
fi

# Libera portas no firewall local, se ufw estiver ativo
if command -v ufw >/dev/null 2>&1; then
  sudo ufw allow 80/tcp || true
  sudo ufw allow 443/tcp || true
fi

echo ">> subindo containers..."
sudo docker compose up -d --build

echo ">> aguardando healthcheck..."
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:3000/api/health >/dev/null 2>&1; then
    echo ">> backend OK em http://127.0.0.1:3000/api/health"
    break
  fi
  sleep 2
done

echo ""
echo ">> pronto. Falta apontar o DNS (DuckDNS) para o IP desta VM:"
curl -s https://api.ipify.org; echo ""
echo ">> e ajustar o domínio no Caddyfile + docker compose restart caddy"
sudo docker compose ps
