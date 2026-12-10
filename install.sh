#!/usr/bin/env bash
# Instalador do Prospectador E10 (Ubuntu/Debian).
# Uso: curl -fsSL <url-deste-arquivo> | bash
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/srconte/Prospectador.git}"
BRANCH="${BRANCH:-claude/focused-wright-4gqks1}"
DIR="${DIR:-/opt/prospectador}"
PORT="${PORT:-3000}"

echo "==> Instalando dependências (Docker, git)..."
if ! command -v docker >/dev/null 2>&1; then
  curl -fsSL https://get.docker.com | sh
fi
if ! command -v git >/dev/null 2>&1; then
  apt-get update -y && apt-get install -y git
fi

echo "==> Baixando o projeto em $DIR ..."
if [ -d "$DIR/.git" ]; then
  git -C "$DIR" fetch origin "$BRANCH" && git -C "$DIR" checkout -q "$BRANCH" && git -C "$DIR" reset -q --hard "origin/$BRANCH"
else
  git clone -q --branch "$BRANCH" "$REPO_URL" "$DIR"
fi
cd "$DIR"

gerar_senha() { od -An -N64 -tx1 /dev/urandom | tr -d ' \n' | cut -c1-"$1"; }

if [ ! -f .env ] || grep -q '^PANEL_PASSWORD=troque-esta-senha' .env; then
  echo "==> Criando configuração (.env)..."
  cp .env.example .env
  sed -i "s/^PANEL_PASSWORD=.*/PANEL_PASSWORD=$(gerar_senha 12)/" .env
  sed -i "s/^WA_MODE=.*/WA_MODE=simulado/" .env
  sed -i "s/^PORT=.*/PORT=$PORT/" .env
  sed -i "s/^SESSION_SECRET=.*/SESSION_SECRET=$(gerar_senha 32)/" .env
fi

# Usa uma porta livre para não conflitar com outros sistemas da VPS
porta_ocupada() {
  if command -v ss >/dev/null 2>&1 && ss -ltnH 2>/dev/null | awk '{print $4}' | grep -Eq "[:.]$1\$"; then return 0; fi
  timeout 1 bash -c "echo > /dev/tcp/127.0.0.1/$1" 2>/dev/null
}
PORT="$(grep '^PORT=' .env | cut -d= -f2)"; PORT="${PORT:-3000}"
if ! docker ps --format '{{.Names}}' | grep -qx prospectador && porta_ocupada "$PORT"; then
  echo "==> Porta $PORT já está em uso por outro sistema. Procurando uma porta livre..."
  for p in $(seq 3001 3999); do
    if ! porta_ocupada "$p"; then PORT="$p"; break; fi
  done
  sed -i "s/^PORT=.*/PORT=$PORT/" .env
  echo "==> Usando a porta $PORT"
fi

echo "==> Subindo o sistema (a primeira vez leva alguns minutos)..."
docker compose up -d --build

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q "Status: active"; then
  ufw allow "$PORT"/tcp >/dev/null || true
fi

IP="$(curl -fsS https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')"
echo
echo "=============================================="
echo " Prospectador instalado!"
echo " Acesse:  http://$IP:$PORT"
echo " Senha:   $(grep '^PANEL_PASSWORD=' .env | cut -d= -f2)"
echo " Modo:    $(grep '^WA_MODE=' .env | cut -d= -f2)  (troque para 'real' no arquivo $DIR/.env quando quiser enviar de verdade)"
echo "=============================================="
