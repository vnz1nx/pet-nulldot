#!/usr/bin/env bash
set -euo pipefail
cd /home/piedade/Documentos/Projetos/null-dot
exec ./node_modules/.bin/electron \
  --no-sandbox \
  --ozone-platform=x11 \
  --enable-transparent-visuals \
  --disable-gpu-compositing \
  . "$@"
