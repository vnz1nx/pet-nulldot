# Null-Dot (`pet-nulldot`)

![Preview de pet-nulldot](./docs/preview.png)

| Roteador Multi-Modelo (Offline & Nuvem) | Mascote Interativo Mini-vnz1nxz & Rotina Viva |
| :---: | :---: |
| ![Roteador Multi-Modelo (Offline & Nuvem)](./docs/preview-2.png) | ![Mascote Interativo Mini-vnz1nxz & Rotina Viva](./docs/preview-3.png) |


Agente desktop autônomo multi-modelo com mascote interativo em overlay transparente, automações locais e suporte a IA offline e em nuvem.

## O que é

O **Null-Dot** é um assistente pessoal desktop desenvolvido em **Electron + React + TypeScript + Node.js + Python**, que combina um mascote animado na área de trabalho (*Mini-vnz1nxz*) com um painel de comando e um backend de agente capaz de conversar, executar ferramentas locais, agendar rotinas e integrar-se a múltiplos provedores de IA.

## Qual necessidade atende

Assistentes de IA tradicionais ficam presos a abas de navegador, dependem de um único provedor em nuvem e não interagem com o ambiente local do usuário. O **Null-Dot** foi criado para reunir em um único aplicativo desktop: presença visual leve sempre acessível, fallback automático entre modelos **offline** e **online**, automação real da máquina com camada de aprovação humana para comandos perigosos e integração direta com o fluxo pessoal de tarefas (*TaskHub*).

## O que oferece

- **Mascote interativo em overlay (`src/pet/`):** janela transparente com física própria (`petPhysics.ts`), sprites animados e percepção contextual de tela (`screenSense.ts`).
- **Roteamento multi-modelo (`server/providers/`):** suporte unificado para provedores locais (**Ollama**, **Bonsai Local**) e em nuvem (**OpenAI**, **Google Gemini**, **Anthropic**, **Codex CLI**), com detecção automática de conectividade.
- **Agente com ferramentas locais (`server/agent/`):**
  - Automação de navegador com `playwright-core` e busca na web (`webSearch.ts`).
  - Controle de aplicativos, sessão desktop (`desktopSession.py` / `ydotool.ts`) e criação de designs offline (`offlineDesign.ts`).
  - Memória persistente, lembretes e agendamentos recorrentes (`node-cron` + banco local `server/db.ts`).
  - **Camada de segurança (`approvals.ts`):** comandos destrutivos (`rm -rf`, `sudo`, `dd`, `mkfs`, `git push/reset --hard`, `apt remove`, etc.) exigem aprovação explícita do usuário antes de executar.
- **Integração com TaskHub (`taskhubBridge.ts` / `taskhubControl.ts`):** ponte para consultar e controlar tarefas do ecossistema TaskHub.
- **Empacotamento Linux:** script pronto para gerar pacote `.deb` (`scripts/build-deb.sh`).

## Como usar

### Requisitos
- **Node.js 20+** e **npm**
- **Linux** (X11 ou Wayland) com Electron suportado
- **Python 3** (para módulos auxiliares de sessão desktop)
- Opcional: **Ollama** ou servidor local **Bonsai** para execução 100% offline, ou chaves de API configuradas no painel do app.

### Instalação e execução
```bash
# 1. Clonar o repositório
git clone https://github.com/vnz1nx/pet-nulldot.git
cd pet-nulldot

# 2. Instalar dependências
npm install

# 3. Compilar interface (Vite) e processo principal (TypeScript)
npm run build

# 4. Iniciar o aplicativo (X11 com transparência)
npm start

# Ou iniciar em sessão Wayland nativa
npm run start:wayland
```

### Desenvolvimento e empacotamento
```bash
# Servidor Vite em modo dev
npm run dev

# Gerar pacote .deb para Debian/Ubuntu
npm run build:deb
```

### Stack principal
- **Desktop & UI:** Electron 37, React 19, TypeScript, Vite, Tailwind CSS v4
- **Agente & Automação:** Node.js, WebSocket (`ws`), Zod, `node-cron`, Playwright Core, Python

## Decisões Técnicas & Aprendizados

- **Roteamento multi-modelo com fallback offline automático (`server/providers/router.ts`):** verificar a tabela de rotas IPv4 do Linux (`/proc/net/route`) antes de chamar provedores em nuvem evita timeouts travando a UI e alterna imediatamente para modelos locais (Ollama / Bonsai).
- **Segurança explícita antes de comandos destrutivos (`server/agent/tools.ts` + `approvals.ts`):** em vez de confiar cegamente no LLM para executar shell, expressões de alto risco (`rm -rf`, `sudo`, `dd`, `mkfs`, `git push/reset --hard`, `apt remove`) são retidas em uma fila de aprovação humana no painel.
- **Desacoplamento Electron ↔ Backend local:** manter o motor de agente em servidor HTTP/WebSocket local (`127.0.0.1:3847`) permite reiniciar a interface ou integrar ferramentas externas (como o TaskHub) sem perder contexto de sessão.

---

## Propriedade Intelectual e Direitos Autorais

**Copyright © 2026 Marcos Vinicius Goncalves Piedade (vnz1nxz). Todos os direitos reservados.**

Todo o código-fonte, arquitetura, design, interface e ativos originais deste projeto são de propriedade intelectual exclusiva de **Marcos Vinicius Goncalves Piedade (vnz1nxz)**. É proibida a cópia, redistribuição, modificação ou uso comercial/não comercial por terceiros sem autorização prévia e por escrito do titular. Consulte o arquivo [LICENSE](./LICENSE) para os termos completos.
