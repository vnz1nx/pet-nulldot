#!/usr/bin/env bash
set -euo pipefail

# Se já houver uma instância saudável do Null Dot rodando, apenas abre o painel sem duplicar processo/ícone
if curl -fsS --max-time 0.4 http://127.0.0.1:3847/api/health >/dev/null 2>&1; then
  curl -fsS --max-time 0.8 -X POST http://127.0.0.1:3847/api/panel/show >/dev/null 2>&1 || true
  exit 0
fi

# Limpa eventual processo zumbi órfão do Null Dot (sem servidor ativo) antes de subir uma nova instância
ZOMBIES="$(pgrep -f '[n]ull-dot/node_modules/.*/electron' 2>/dev/null || true)"
if [ -n "$ZOMBIES" ]; then
  kill $ZOMBIES 2>/dev/null || true
  sleep 0.4
  kill -9 $ZOMBIES 2>/dev/null || true
  sleep 0.2
fi

cd /home/piedade/Documentos/Projetos/null-dot
exec ./node_modules/.bin/electron \
  --no-sandbox \
  --ozone-platform=x11 \
  --enable-transparent-visuals \
  --disable-gpu-compositing \
  --js-flags=--max-old-space-size=160 \
  --renderer-process-limit=2 \
  --disable-features=SpareRendererForSitePerProcess,ScreenAIOCREnabled \
  . "$@"
