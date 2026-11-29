#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSION="$(node -p "require('${PROJECT_DIR}/package.json').version")"
ARCH="amd64"
PKG_NAME="null-dot"
OUT_DIR="${1:-${HOME}/Downloads}"
OUT_DEB="${OUT_DIR}/${PKG_NAME}_${VERSION}_${ARCH}.deb"

echo "==> [1/5] Compilando Null Dot v${VERSION}..."
cd "${PROJECT_DIR}"
npm run build

STAGE="$(mktemp -d /tmp/null-dot-deb.XXXXXX)"
trap 'rm -rf "${STAGE}"' EXIT

APP_DIR="${STAGE}/opt/null-dot/app"
RUNTIME_DIR="${STAGE}/opt/null-dot/electron-runtime"

echo "==> [2/5] Montando estrutura do pacote em ${STAGE}..."
mkdir -p \
  "${STAGE}/DEBIAN" \
  "${APP_DIR}/electron" \
  "${APP_DIR}/assets" \
  "${APP_DIR}/node_modules" \
  "${RUNTIME_DIR}" \
  "${STAGE}/usr/bin" \
  "${STAGE}/usr/share/applications" \
  "${STAGE}/usr/share/icons/hicolor/256x256/apps" \
  "${STAGE}/etc/xdg/autostart"

# Runtime Electron completo (autossuficiente em /opt/null-dot/electron-runtime)
cp -a "${PROJECT_DIR}/node_modules/electron/dist/." "${RUNTIME_DIR}/"

# Arquivos da aplicação compilada
cp -a "${PROJECT_DIR}/dist" "${APP_DIR}/dist"
cp -a "${PROJECT_DIR}/dist-electron" "${APP_DIR}/dist-electron"
install -Dm0644 "${PROJECT_DIR}/server/agent/desktopSession.py" "${APP_DIR}/server/agent/desktopSession.py"
cp -a "${PROJECT_DIR}/electron/preload.cjs" "${APP_DIR}/electron/preload.cjs"
cp -a "${PROJECT_DIR}/package.json" "${APP_DIR}/package.json"

# Assets essenciais do mascote e ícones (sem incluir o acervo bruto de backup)
for f in vnz-icon.png icon.png null-signal-spritesheet.webp pet.json; do
  if [[ -f "${PROJECT_DIR}/assets/${f}" ]]; then
    cp -a "${PROJECT_DIR}/assets/${f}" "${APP_DIR}/assets/${f}"
  fi
done

# Copia somente as dependências de produção necessárias para o processo Node/Electron (ws, node-cron, playwright-core, zod)
echo "==> [3/5] Empacotando dependências de produção..."
node - "${PROJECT_DIR}" "${APP_DIR}/node_modules" <<'NODE'
const fs = require("node:fs");
const path = require("node:path");

const projectDir = process.argv[2];
const outModules = process.argv[3];
const srcModules = path.join(projectDir, "node_modules");
const rootPkg = JSON.parse(fs.readFileSync(path.join(projectDir, "package.json"), "utf8"));

const prodRoots = Object.keys(rootPkg.dependencies || {}).filter(
  (name) => name !== "react" && name !== "react-dom"
);
const visited = new Set();
const queue = [...prodRoots];

while (queue.length > 0) {
  const name = queue.shift();
  if (!name || visited.has(name)) continue;
  const modDir = path.join(srcModules, name);
  if (!fs.existsSync(modDir)) continue;
  visited.add(name);

  const dstDir = path.join(outModules, name);
  fs.mkdirSync(path.dirname(dstDir), { recursive: true });
  fs.cpSync(modDir, dstDir, { recursive: true, dereference: true });

  const pkgPath = path.join(modDir, "package.json");
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      for (const dep of Object.keys(pkg.dependencies || {})) {
        if (!visited.has(dep)) queue.push(dep);
      }
      for (const dep of Object.keys(pkg.optionalDependencies || {})) {
        if (!visited.has(dep) && fs.existsSync(path.join(srcModules, dep))) {
          queue.push(dep);
        }
      }
    } catch {
      // ignora package.json malformado
    }
  }
}

console.log(`Dependências empacotadas (${visited.size}):`, [...visited].sort().join(", "));
NODE

# Script lançador instalado em /opt/null-dot/launch.sh
cat > "${STAGE}/opt/null-dot/launch.sh" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd /opt/null-dot/app
exec /opt/null-dot/electron-runtime/electron \
  --no-sandbox \
  --ozone-platform=x11 \
  --enable-transparent-visuals \
  --disable-gpu-compositing \
  . "$@"
EOF
chmod 755 "${STAGE}/opt/null-dot/launch.sh"
ln -s "/opt/null-dot/launch.sh" "${STAGE}/usr/bin/null-dot"

# Ícone do sistema
cp -a "${PROJECT_DIR}/assets/vnz-icon.png" "${STAGE}/usr/share/icons/hicolor/256x256/apps/null-dot.png"

# Entrada no menu de aplicativos
cat > "${STAGE}/usr/share/applications/null-dot.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Version=1.0
Name=Null Dot
Comment=Mascote Mini-vnz1nxz e agente local multi-modelos
Exec=/usr/bin/null-dot --show-panel
Icon=null-dot
Terminal=false
Categories=Utility;Development;
StartupNotify=false
EOF

# Autostart no login (inicia na barra superior sem abrir painel na frente)
cat > "${STAGE}/etc/xdg/autostart/null-dot.desktop" <<'EOF'
[Desktop Entry]
Type=Application
Version=1.0
Name=Null Dot
Comment=Mascote e agente local Null Dot na barra superior
Exec=/usr/bin/null-dot
Icon=null-dot
Terminal=false
StartupNotify=false
Categories=Utility;
X-GNOME-Autostart-enabled=true
EOF

INSTALLED_KB="$(du -sk "${STAGE}/opt" "${STAGE}/usr" "${STAGE}/etc" | awk '{s+=$1} END {print s}')"

cat > "${STAGE}/DEBIAN/control" <<EOF
Package: ${PKG_NAME}
Version: ${VERSION}
Section: utils
Priority: optional
Architecture: ${ARCH}
Installed-Size: ${INSTALLED_KB}
Maintainer: vnzinxz <vnzinxz@local>
Depends: libgtk-3-0 | libgtk-3-0t64, libnss3, libasound2 | libasound2t64, libgbm1, libx11-6, libxext6, python3
Recommends: ydotool, bubblewrap, ripgrep, wl-clipboard
Description: Null Dot — Mascote Mini-vnz1nxz e agente local multi-modelos
 Mascote animado Mini-vnz1nxz (e Null Signal) na barra inferior em múltiplos
 monitores com modo estudo (plaquinha cronômetro), modo PC, devocional, oração,
 descanso, interações de mouse no GNOME Wayland e agente local multi-modelos.
EOF

cat > "${STAGE}/DEBIAN/postinst" <<'EOF'
#!/usr/bin/env bash
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
EOF
chmod 755 "${STAGE}/DEBIAN/postinst"

cat > "${STAGE}/DEBIAN/postrm" <<'EOF'
#!/usr/bin/env bash
set -e
if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database -q /usr/share/applications || true
fi
if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -q -t -f /usr/share/icons/hicolor || true
fi
exit 0
EOF
chmod 755 "${STAGE}/DEBIAN/postrm"

echo "==> [4/5] Validando arquivos .desktop..."
desktop-file-validate "${STAGE}/usr/share/applications/null-dot.desktop"
desktop-file-validate "${STAGE}/etc/xdg/autostart/null-dot.desktop"

echo "==> [5/5] Empacotando ${OUT_DEB}..."
mkdir -p "${OUT_DIR}"
fakeroot dpkg-deb --build -Zxz "${STAGE}" "${OUT_DEB}"

echo "==> Concluído:"
ls -lh "${OUT_DEB}"
dpkg-deb --info "${OUT_DEB}" | head -n 20
