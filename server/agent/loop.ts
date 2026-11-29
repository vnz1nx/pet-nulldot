import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  addMessage,
  listMemories,
  listMessages,
  readGuidelines,
  updateThreadTitle,
  type ModelConfig,
  type ProviderId
} from "../db.js";
import { eventBus } from "../events.js";
import { finishBonsaiTurnIfImmediate } from "../providers/bonsaiLocal.js";
import { routeChat, type RoutedResult } from "../providers/router.js";
import type { ChatMessage } from "../providers/types.js";
import {
  closeDesktopApp,
  listInstalledApps,
  matchOpenAppRequest,
  openDesktopApp,
  openFileOrPath
} from "./applications.js";
import { runDesktopRequest } from "./desktopSession.js";
import { dotRepl } from "./repl.js";
import { matchTaskHubRequest, readTaskHubRequest } from "./taskhub.js";
import { matchTaskHubControl, runTaskHubControl } from "./taskhubControl.js";
import { directTools } from "./tools.js";
import { matchSearchCommand, runWebSearch } from "./webSearch.js";

export interface AgentStepLog {
  tool: string;
  args: Record<string, unknown>;
  resultPreview: string;
}

export interface AgentRunOutput {
  reply: string;
  routed: RoutedResult | null;
  steps: AgentStepLog[];
}

function buildEnvironmentSummary(): string {
  const home = os.homedir();
  const user = (() => {
    try {
      return os.userInfo().username;
    } catch {
      return path.basename(home);
    }
  })();

  const candidateDirs = [
    "Área de trabalho",
    "Desktop",
    "Documentos",
    "Downloads",
    "Imagens",
    "Vídeos",
    "Músicas",
    "Projetos"
  ];
  const existingDirs = candidateDirs
    .map((name) => path.join(home, name))
    .filter((full) => fs.existsSync(full));

  return [
    `- Usuário Linux: \`${user}\``,
    `- Pasta pessoal (HOME / ~): \`${home}\``,
    existingDirs.length > 0 ? `- Pastas principais: ${existingDirs.map((d) => `\`${d}\``).join(", ")}` : ""
  ]
    .filter(Boolean)
    .join("\n");
}

function buildRecentContextBlock(existing: Array<{ role: string; meta_json: string | null }>): string {
  const recentPaths: string[] = [];
  const recentApps: string[] = [];

  for (const m of existing.slice(-8)) {
    if (m.role !== "assistant" || !m.meta_json) continue;
    try {
      const meta = JSON.parse(m.meta_json) as { steps?: AgentStepLog[] };
      if (!Array.isArray(meta.steps)) continue;
      for (const s of meta.steps) {
        if (["fs_find", "fs_read", "fs_write", "fs_edit", "fs_append", "open_path"].includes(s.tool)) {
          const argPath = typeof s.args?.path === "string" ? s.args.path : null;
          if (argPath && (argPath.includes("/") || argPath.startsWith("~"))) {
            recentPaths.push(argPath);
          }
          const matches = s.resultPreview.match(/\/home\/[^\n\r`"'()]+/g);
          if (matches) {
            for (const found of matches.slice(0, 3)) {
              recentPaths.push(found.trim());
            }
          }
        }
        if (["app_open", "app_close", "desktop_window"].includes(s.tool)) {
          const appName = typeof s.args?.name === "string" ? s.args.name : typeof s.args?.app === "string" ? s.args.app : null;
          if (appName) recentApps.push(appName);
        }
      }
    } catch {
      // ignora meta inválido
    }
  }

  const uniquePaths = [...new Set(recentPaths)].slice(-5);
  const uniqueApps = [...new Set(recentApps)].slice(-4);
  if (uniquePaths.length === 0 && uniqueApps.length === 0) return "";

  const lines: string[] = ["## Contexto Recente desta Conversa"];
  if (uniquePaths.length > 0) {
    lines.push(`- Arquivos/pastas recentes: ${uniquePaths.map((p) => `\`${p}\``).join(", ")}`);
  }
  if (uniqueApps.length > 0) {
    lines.push(`- Aplicativos recentes: ${uniqueApps.join(", ")}`);
  }
  return `\n\n${lines.join("\n")}`;
}

function buildSystemPrompt(recentContextBlock = ""): string {
  const guidelines = readGuidelines().trim();
  const memories = listMemories(30);
  const skills = directTools.skillList();

  const memBlock =
    memories.length > 0
      ? memories.map((m) => `- [id:${m.id} | ${m.category}] ${m.content}`).join("\n")
      : "(nenhuma memória salva ainda)";

  const skillBlock = skills.length > 0 ? skills.join(", ") : "(nenhuma skill)";
  const guidelinesSection = guidelines ? `${guidelines}\n\n` : "";

  return `${guidelinesSection}## Ambiente Local Real (use sempre estes caminhos)
${buildEnvironmentSummary()}${recentContextBlock}

## Memórias Persistentes Salvas (verdade atual do usuário)
${memBlock}

## Skills Instaladas em ~/.null-dot/skills
${skillBlock}

## Protocolo Técnico de Ferramentas
Você TEM controle real do computador através das ferramentas abaixo. Sempre que o usuário pedir para abrir ou fechar programas, abrir arquivos/pastas/links, procurar, ler, criar, escrever ou editar arquivos, salvar/apagar memórias ou operar o sistema, responda com bloco(s) \`\`\`tool\`\`\` contendo JSON válido:

Exemplos:
\`\`\`tool
{"tool": "app_open", "args": {"name": "Calculadora"}}
\`\`\`
\`\`\`tool
{"tool": "open_path", "args": {"path": "/home/piedade/Área de trabalho/arquivo.txt"}}
\`\`\`

Regras técnicas obrigatórias de execução:
- NUNCA afirme que abriu, fechou, criou, escreveu, editou, salvou, memorizou ou apagou algo se não tiver emitido o bloco \`\`\`tool\`\`\` correspondente antes e recebido o resultado.
- NUNCA diga que "não tem acesso" a arquivos ou programas locais quando houver ferramenta disponível abaixo — entenda o pedido do usuário (inclusive referências como "esse arquivo", "fecha ele", "edite o que você criou" usando o histórico e o Contexto Recente acima) e execute a ferramenta certa.
- Quando o usuário mencionar um arquivo ou pasta pelo nome sem caminho completo, use \`fs_find\` para localizar o caminho real (ou \`open_path\` se for apenas para abrir) em vez de inventar um caminho.
- Para abrir um **programa/aplicativo**, use \`app_open\`. Para **fechar** um programa ou janela aberta, use \`app_close\`.
- Para abrir um **arquivo, pasta ou link** (ex.: "abra esse arquivo"), use SEMPRE \`open_path\` com o caminho exato do arquivo — NUNCA \`app_open\`.
- Para criar um arquivo novo ou reescrever um arquivo inteiro, use \`fs_write\`. Para alterar apenas um trecho de um arquivo existente, leia antes com \`fs_read\` (se ainda não leu) e edite com \`fs_edit\`. Para acrescentar texto ao final, use \`fs_append\`.
- Você pode encadear várias etapas (ex.: \`fs_find\` -> \`fs_read\` -> \`fs_edit\` -> \`open_path\`) ou emitir múltiplos blocos \`\`\`tool\`\`\` quando fizer sentido, mas execute apenas o que foi pedido (se o usuário pedir só para procurar, não abra automaticamente).
- Copie literalmente os caminhos exatos retornados pelas ferramentas (nunca troque o nome do usuário ou de pastas) e, ao finalizar, confirme de forma clara e direta o que foi feito.
- Quando o usuário pedir para salvar/guardar/lembrar algo na memória, emita \`memory_save\` primeiro (e use \`memory_delete\` se precisar remover uma memória antiga conflitante).
- Para interagir com controles/botões/campos de uma janela gráfica aberta (ou ver o que há na tela/janelas sem tirar print), use \`desktop_window\` (AT-SPI2) ou \`desktop_input\`. Nunca use \`desktop_screenshot\` apenas para inspecionar a tela — só tire print se o usuário pedir explicitamente para capturar/salvar uma imagem da tela.
- Se o usuário pedir apenas para redigir/explicar algo sem pedir arquivo ou programa, responda diretamente no chat sem bloco \`\`\`tool\`\`\`.
- A busca na internet usa o comando \`/pesquisar\` no início da mensagem.

Ferramentas disponíveis (\`{"tool": "...", "args": {...}}\`):
1. \`app_open\` — abre aplicativo instalado. args: \`{ "name": "Chrome|Calculadora|VS Code|Terminal|..." }\`
2. \`app_close\` — fecha aplicativo ou janela aberta. args: \`{ "name": "Chrome|Calculadora|...", "window"?: "título opcional" }\`
3. \`app_list\` — lista aplicativos instalados. args: \`{ "filter"?: "termo opcional" }\`
4. \`open_path\` — abre arquivo, pasta ou link no app padrão. args: \`{ "path": "~/Área de trabalho/arquivo.txt ou nome do arquivo/pasta ou https://..." }\`
5. \`fs_find\` — procura arquivos e pastas pelo nome. args: \`{ "query": "modo caverna", "path"?: "~" }\`
6. \`fs_read\` — lê o conteúdo de um arquivo. args: \`{ "path": "..." }\`
7. \`fs_write\` — cria ou sobrescreve um arquivo. args: \`{ "path": "...", "content": "..." }\`
8. \`fs_edit\` — substitui um trecho exato em arquivo existente. args: \`{ "path": "...", "old_text": "...", "new_text": "...", "replace_all"?: false }\`
9. \`fs_append\` — adiciona texto ao final de um arquivo (cria se não existir). args: \`{ "path": "...", "content": "..." }\`
10. \`fs_list\` — lista arquivos e pastas de um diretório. args: \`{ "path": "~" }\`
11. \`fs_search\` — busca texto DENTRO do conteúdo de arquivos. args: \`{ "pattern": "...", "path": "~" }\`
12. \`desktop_window\` — interage com controles/campos de uma janela aberta. args: \`{ "app": "Editor de Texto", "instruction": "escreva Olá", "launch"?: true, "window"?: "..." }\`
13. \`desktop_input\` — teclado/mouse direto na janela ativa. args: \`{ "op": "move"|"click"|"type"|"key", "x"?: 0, "y"?: 0, "text"?: "...", "key"?: "..." }\`
14. \`desktop_screenshot\` — captura a tela atual. args: \`{}\`
15. \`shell_exec\` — executa comando no terminal Linux. args: \`{ "command": "...", "cwd": "~" }\`
16. \`browser\` — automação web controlada. args: \`{ "op": "goto"|"snapshot"|"click"|"fill"|"eval"|"close", "url"?: "...", "selector"?: "...", "text"?: "...", "script"?: "..." }\`
17. \`repl_js\` — NodeREPL persistente (\`dot.fs\`, \`dot.app\`, \`dot.openPath\`, \`dot.shell\`, \`dot.memory\`). args: \`{ "code": "..." }\`
18. \`memory_save\` — args: \`{ "content": "...", "category": "preferencia|fato|projeto|geral", "importance": 1..5 }\`
19. \`memory_delete\` — args: \`{ "query": "id da memória (mem_...) ou trecho do texto a apagar" }\`
20. \`skill_read\` / \`skill_save\` — args: \`{ "name": "...", "content"?: "..." }\`
21. \`schedule_create\` — args: \`{ "name": "...", "cron": "0 8 * * *", "prompt": "..." }\`

Quando já tiver concluído as ferramentas necessárias, entregue a resposta final clara e objetiva em português do Brasil sem bloco \`\`\`tool\`\`\`.`;
}

const KNOWN_TOOLS = new Set([
  "repl_js",
  "repl_reset",
  "fs_read",
  "fs_write",
  "fs_edit",
  "fs_append",
  "fs_find",
  "fs_list",
  "fs_search",
  "shell_exec",
  "app_open",
  "app_close",
  "app_list",
  "open_path",
  "desktop_window",
  "browser",
  "desktop_screenshot",
  "desktop_input",
  "memory_save",
  "memory_delete",
  "skill_read",
  "skill_save",
  "schedule_create"
]);

const TOOL_ALIASES: Record<string, string> = {
  // Memória
  save_memory: "memory_save",
  add_memory: "memory_save",
  remember: "memory_save",
  salvar_memoria: "memory_save",
  "memory.save": "memory_save",
  "dot.memory.save": "memory_save",
  delete_memory: "memory_delete",
  remove_memory: "memory_delete",
  forget_memory: "memory_delete",
  forget: "memory_delete",
  apagar_memoria: "memory_delete",
  esquecer_memoria: "memory_delete",
  "memory.delete": "memory_delete",
  "dot.memory.delete": "memory_delete",
  // Aplicativos e abertura de arquivos
  open_app: "app_open",
  launch_app: "app_open",
  start_app: "app_open",
  abrir_app: "app_open",
  abrir_programa: "app_open",
  "app.open": "app_open",
  close_app: "app_close",
  kill_app: "app_close",
  quit_app: "app_close",
  window_close: "app_close",
  close_window: "app_close",
  fechar_app: "app_close",
  fechar_programa: "app_close",
  "app.close": "app_close",
  list_apps: "app_list",
  listar_apps: "app_list",
  "app.list": "app_list",
  open_file: "open_path",
  file_open: "open_path",
  open_folder: "open_path",
  open_dir: "open_path",
  open_url: "open_path",
  abrir_arquivo: "open_path",
  abrir_pasta: "open_path",
  "xdg_open": "open_path",
  // Arquivos
  find_file: "fs_find",
  find_files: "fs_find",
  file_find: "fs_find",
  search_file: "fs_find",
  procurar_arquivo: "fs_find",
  "fs.find": "fs_find",
  read_file: "fs_read",
  file_read: "fs_read",
  ler_arquivo: "fs_read",
  "fs.read": "fs_read",
  write_file: "fs_write",
  create_file: "fs_write",
  save_file: "fs_write",
  file_write: "fs_write",
  criar_arquivo: "fs_write",
  escrever_arquivo: "fs_write",
  "fs.write": "fs_write",
  edit_file: "fs_edit",
  modify_file: "fs_edit",
  replace_in_file: "fs_edit",
  editar_arquivo: "fs_edit",
  "fs.edit": "fs_edit",
  append_file: "fs_append",
  add_to_file: "fs_append",
  "fs.append": "fs_append",
  list_files: "fs_list",
  list_dir: "fs_list",
  listar_pasta: "fs_list",
  "fs.list": "fs_list",
  search_files: "fs_search",
  grep: "fs_search",
  "fs.search": "fs_search",
  // Shell / Desktop
  run_command: "shell_exec",
  exec: "shell_exec",
  bash: "shell_exec",
  terminal: "shell_exec",
  desktop_action: "desktop_window",
  window_action: "desktop_window"
};

function resolveToolName(name: string): string | null {
  const norm = name.trim().toLowerCase();
  if (KNOWN_TOOLS.has(norm)) return norm;
  return TOOL_ALIASES[norm] ?? null;
}

function normalizeParsedTool(
  raw: Record<string, unknown>,
  fromExplicitToolFence: boolean
): { tool: string; args: Record<string, unknown> } | null {
  const rawName = typeof raw.tool === "string" ? raw.tool : typeof raw.name === "string" ? raw.name : null;
  if (rawName) {
    const resolved = resolveToolName(rawName);
    if (resolved) {
      const candidateArgs = raw.args ?? raw.arguments ?? raw.parameters;
      const args =
        candidateArgs && typeof candidateArgs === "object" && !Array.isArray(candidateArgs)
          ? (candidateArgs as Record<string, unknown>)
          : Object.fromEntries(
              Object.entries(raw).filter(([k]) => !["tool", "name", "args", "arguments", "parameters"].includes(k))
            );
      return { tool: resolved, args };
    }
  }

  // Formato {"shell_exec": {"command": "..."}} ou {"memory_save": {"content": "..."}}
  for (const key of Object.keys(raw)) {
    const resolved = resolveToolName(key);
    if (resolved && raw[key] && typeof raw[key] === "object" && !Array.isArray(raw[key])) {
      return { tool: resolved, args: raw[key] as Record<string, unknown> };
    }
  }

  // Modelos locais às vezes enviam ```tool\n{"command": "..."}\n``` sem o envelope {"tool": ..., "args": ...}
  if (!fromExplicitToolFence) return null;
  if (typeof raw.memory === "string" || typeof raw.fact === "string") {
    return { tool: "memory_save", args: { content: raw.memory ?? raw.fact, ...raw } };
  }
  if (typeof raw.content === "string" && !("path" in raw) && !("name" in raw) && !("file" in raw)) {
    return { tool: "memory_save", args: raw };
  }
  if (typeof raw.command === "string") return { tool: "shell_exec", args: raw };
  if (typeof raw.code === "string") return { tool: "repl_js", args: raw };
  if (typeof raw.old_text === "string" || typeof raw.oldText === "string") return { tool: "fs_edit", args: raw };
  if (typeof raw.pattern === "string") return { tool: "fs_search", args: raw };
  if (typeof raw.query === "string" && !("id" in raw)) return { tool: "fs_find", args: raw };
  if ((typeof raw.path === "string" || typeof raw.file === "string") && (typeof raw.content === "string" || typeof raw.text === "string")) {
    return { tool: "fs_write", args: raw };
  }
  if (typeof raw.path === "string" || typeof raw.file === "string") return { tool: "fs_read", args: raw };
  if (typeof raw.cron === "string" && typeof raw.prompt === "string") return { tool: "schedule_create", args: raw };
  if (typeof raw.op === "string" && ("url" in raw || "selector" in raw || "script" in raw)) {
    return { tool: "browser", args: raw };
  }
  if (typeof raw.op === "string") return { tool: "desktop_input", args: raw };
  return null;
}

function tryParseJsonLooseItems(rawBody: string): Array<Record<string, unknown>> {
  const trimmed = rawBody.trim();
  if (!trimmed) return [];

  for (const candidate of [trimmed, `{${trimmed}}`]) {
    try {
      const parsed = JSON.parse(candidate);
      if (Array.isArray(parsed)) {
        return parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object" && !Array.isArray(x)));
      }
      if (parsed && typeof parsed === "object") {
        return [parsed as Record<string, unknown>];
      }
    } catch {
      // tenta próxima variante
    }
  }

  // Fallback para múltiplos objetos JSON em linhas separadas dentro do mesmo bloco ```tool
  const lineItems: Array<Record<string, unknown>> = [];
  for (const line of trimmed.split("\n")) {
    const l = line.trim();
    if (!l.startsWith("{") || !l.endsWith("}")) continue;
    try {
      const parsed = JSON.parse(l);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        lineItems.push(parsed as Record<string, unknown>);
      }
    } catch {
      // ignora linha inválida
    }
  }
  return lineItems;
}

function parseToolCalls(text: string): Array<{ tool: string; args: Record<string, unknown> }> {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const calls: Array<{ tool: string; args: Record<string, unknown> }> = [];
  const seen = new Set<string>();

  const pushUnique = (call: { tool: string; args: Record<string, unknown> } | null) => {
    if (!call) return;
    const key = `${call.tool}:${JSON.stringify(call.args)}`;
    if (seen.has(key)) return;
    seen.add(key);
    calls.push(call);
  };

  // 1) Bloco ```tool ... ``` / ```json ... ``` / <tool_call> ... </tool_call>
  const blockRegex = /(?:```(tool|json)?|<tool(?:_call)?>)\s*([\s\S]*?)(?:```|<\/tool(?:_call)?>|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(cleaned)) !== null) {
    const fenceLang = (match[1] ?? "tool").toLowerCase();
    const items = tryParseJsonLooseItems(match[2]);
    for (const parsed of items) {
      pushUnique(normalizeParsedTool(parsed, fenceLang === "tool"));
    }
  }

  if (calls.length > 0) return calls;

  // 2) Fallback caso o modelo local emita apenas o(s) objeto(s) JSON puro(s) da ferramenta
  for (const loose of tryParseJsonLooseItems(cleaned)) {
    pushUnique(normalizeParsedTool(loose, false));
  }

  return calls;
}

function wantsMemorySave(userText: string): boolean {
  const t = userText.trim();
  if (/\bmem[oó]ria\s+ram\b/i.test(t)) return false;
  if (/^\s*(salva|salve|grava|grave|guarda|guarde|memoriza|memorize|anota|anote)(\s+(isso|a[ií]|essa))?\s*[!.]*$/i.test(t)) {
    return true;
  }
  if (/\b(salv[aeou]\w*|grav[aeou]\w*|guard[aeou]\w*|anot[aeou]\w*|coloc[aeou]\w*|registr[aeou]\w*|adicion[aeou]\w*|atualiz[aeou]\w*|memoriz\w*)\b.*\b(mem[oó]ria|isso|disso|meu nome|seu nome|prefer[eê]ncia|informa[cç][aã]o)\b/i.test(t)) {
    return true;
  }
  if (/\b(na|em|pra|para\s+a)\s+(sua\s+)?mem[oó]ria\b/i.test(t) && !/\b(o\s+que|quais|mostr|list|tem|h[aá]|est[aá])\b/i.test(t)) {
    return true;
  }
  if (/\b(lembr[ae]\s*(-se)?|nunca\s+esque[cç]a|guarde\s+que|memoriz[ae]\s+que)\b/i.test(t)) {
    return true;
  }
  return false;
}

function wantsMemoryDelete(userText: string): boolean {
  const t = userText.trim();
  if (/\bmem[oó]ria\s+ram\b/i.test(t)) return false;
  return /\b(apag[aeou]\w*|remov[aeou]\w*|exclu[aií]\w*|delet[aeou]\w*|limp[aeou]\w*|tir[aeou]\w*|esquec[aeou]\w*|esque[cç][ae])\b.*\b(mem[oó]ria|isso|disso|que\b|nome|antig[ao])\b/i.test(
    t
  );
}

function wantsLocalAction(userText: string): boolean {
  const t = userText.trim();
  // Ignora perguntas puramente teóricas ("como abrir...", "o que faz...")
  if (/^(?:como|o que|qual|quais|por que|porque|explique|me explique)\b/i.test(t) && !/\b(meu|minha|aqui|esse|essa|este|esta)\b/i.test(t)) {
    return false;
  }
  return /\b(abr[aeiu]\w*|inici[aeo]\w*|fech[aeo]\w*|encerr[aeo]\w*|cri[aeo]\w*|escrev[aeiu]\w*|edit[aeo]\w*|alter[aeo]\w*|modifi(?:qu|c)\w*|atualiz[aeo]\w*|salv[aeo]\w*|adicion[aeo]\w*|acrescent[aeo]\w*|lei[ao]|ler|procur[aeo]\w*|bus(?:qu|c)\w*|encontr[aeo]\w*|ach[aeo]\w*|list[aeo]\w*)\b/i.test(
    t
  );
}

function looksLikeUnperformedActionReply(reply: string): boolean {
  const t = reply.trim();
  if (!t) return true;
  if (
    /\b(n[aã]o tenho acesso|n[aã]o consigo (?:abrir|fechar|criar|editar|ler|acessar)|n[aã]o posso (?:abrir|fechar|criar|editar|ler|acessar)|como (?:uma )?ia|sou um modelo de linguagem)\b/i.test(
      t
    )
  ) {
    return true;
  }
  if (
    /^(?:pronto[,!.\s]+|ok[,!.\s]+|feito[,!.\s]+|certo[,!.\s]+)?(?:eu\s+)?(?:j[aá]\s+)?(?:abri|fechei|encerrei|criei|salvei|editei|alterei|atualizei|adicionei|escrevi|iniciei)\b/i.test(
      t
    )
  ) {
    return true;
  }
  return false;
}

function extractStreamPreview(rawText: string): { isToolCall: boolean; visibleText: string } {
  const trimmed = rawText.trimStart();
  if (
    /^(?:```(?:tool|json)|<tool(?:_call)?>|\{\s*"(?:tool|name|memory_save|memory_delete|shell_exec|app_open|app_close|open_path|fs_find|fs_read|fs_write|fs_edit|fs_append)"|\[\s*\{\s*"(?:tool|name)")/i.test(
      trimmed
    )
  ) {
    return { isToolCall: true, visibleText: "" };
  }
  const fenceIdx = rawText.search(/```(?:tool|json)|<tool(?:_call)?>/i);
  if (fenceIdx >= 0) {
    return { isToolCall: true, visibleText: rawText.slice(0, fenceIdx).trimEnd() };
  }
  return { isToolCall: false, visibleText: rawText };
}

async function executeToolCall(
  tool: string,
  args: Record<string, unknown>
): Promise<{ text: string; imageBase64?: string }> {
  try {
    switch (tool) {
      case "repl_js":
        return { text: await dotRepl.evalJs(String(args.code ?? "")) };
      case "repl_reset":
        return { text: dotRepl.reset() };
      case "fs_read": {
        const filePath = String(args.path ?? args.file ?? args.filepath ?? "");
        return { text: directTools.fsRead(filePath) };
      }
      case "fs_write": {
        const filePath = String(args.path ?? args.file ?? args.filepath ?? "");
        const content = String(args.content ?? args.text ?? args.data ?? "");
        return { text: await directTools.fsWrite(filePath, content) };
      }
      case "fs_edit": {
        const filePath = String(args.path ?? args.file ?? args.filepath ?? "");
        const oldText = String(args.old_text ?? args.oldText ?? args.target ?? args.search ?? args.find ?? "");
        const newText = String(args.new_text ?? args.newText ?? args.replacement ?? args.replace ?? "");
        const replaceAll = Boolean(args.replace_all ?? args.replaceAll);
        return { text: await directTools.fsEdit(filePath, oldText, newText, replaceAll) };
      }
      case "fs_append": {
        const filePath = String(args.path ?? args.file ?? args.filepath ?? "");
        const content = String(args.content ?? args.text ?? args.data ?? "");
        const newline = args.newline === undefined ? true : Boolean(args.newline);
        return { text: await directTools.fsAppend(filePath, content, newline) };
      }
      case "fs_find": {
        const query = String(args.query ?? args.name ?? args.pattern ?? args.filename ?? "");
        const dirPath = String(args.path ?? args.dir ?? "~");
        return { text: directTools.fsFind(query, dirPath) };
      }
      case "fs_list": {
        const dirPath = String(args.path ?? args.dir ?? "~");
        return { text: directTools.fsList(dirPath) };
      }
      case "fs_search": {
        const pattern = String(args.pattern ?? args.query ?? args.text ?? "");
        const dirPath = String(args.path ?? args.dir ?? "~");
        return { text: await directTools.fsSearch(pattern, dirPath) };
      }
      case "shell_exec":
        return { text: await directTools.shellExec(String(args.command ?? ""), String(args.cwd ?? "~")) };
      case "app_open": {
        const name = String(args.name ?? args.app ?? args.application ?? args.program ?? "");
        return { text: await openDesktopApp(name) };
      }
      case "app_close": {
        const name = String(args.name ?? args.app ?? args.application ?? args.program ?? "");
        const windowTitle = typeof args.window === "string" ? args.window : undefined;
        return { text: await closeDesktopApp(name, windowTitle) };
      }
      case "app_list": {
        const filter = typeof args.filter === "string" ? args.filter : typeof args.query === "string" ? args.query : undefined;
        return { text: await listInstalledApps(filter) };
      }
      case "open_path": {
        const target = String(args.path ?? args.file ?? args.target ?? args.name ?? args.url ?? "");
        return { text: await openFileOrPath(target) };
      }
      case "desktop_window": {
        const app = String(args.app ?? args.name ?? "").trim();
        const instruction = typeof args.instruction === "string" ? args.instruction : undefined;
        const windowTitle = typeof args.window === "string" ? args.window : undefined;
        const kindRaw = String(args.kind ?? (instruction ? "action" : "inspect")).toLowerCase();
        const kind = kindRaw === "close" || kindRaw === "inspect" ? kindRaw : "action";
        if (!app) return { text: "Erro: informe o aplicativo em 'app'." };
        if (kind === "close") return { text: await closeDesktopApp(app, windowTitle) };
        const reply = await runDesktopRequest({
          app,
          window: windowTitle,
          kind,
          instruction,
          launch: args.launch === undefined ? true : Boolean(args.launch)
        });
        return { text: reply };
      }
      case "browser":
        return { text: await directTools.browser(args as Parameters<typeof directTools.browser>[0]) };
      case "desktop_screenshot": {
        const shot = await directTools.desktopScreenshot();
        return { text: `Screenshot capturado em ${shot.path}`, imageBase64: shot.base64 };
      }
      case "desktop_input":
        return { text: await directTools.desktopInput(args as Parameters<typeof directTools.desktopInput>[0]) };
      case "memory_save": {
        const content = String(args.content ?? args.text ?? args.memory ?? args.fact ?? args.value ?? "").trim();
        if (!content) {
          return { text: "Erro: campo 'content' vazio ao tentar salvar memória." };
        }
        const m = directTools.memorySave(
          content,
          String(args.category ?? "geral"),
          Number(args.importance ?? 3)
        );
        return { text: `Memória salva no SQLite (${m.id}): [${m.category}] ${m.content}` };
      }
      case "memory_delete": {
        const query = String(args.id ?? args.query ?? args.content ?? args.text ?? args.memory ?? "").trim();
        if (!query) {
          return { text: "Erro: informe 'query' ou 'id' para apagar da memória." };
        }
        const removed = directTools.memoryDelete(query);
        if (removed.length === 0) {
          return { text: `Nenhuma memória encontrada correspondente a "${query}".` };
        }
        return {
          text: `Removida(s) ${removed.length} memória(s): ${removed.map((r) => `${r.id} ("${r.content}")`).join(", ")}`
        };
      }
      case "skill_read":
        return { text: directTools.skillRead(String(args.name ?? "")) };
      case "skill_save":
        return { text: directTools.skillSave(String(args.name ?? ""), String(args.content ?? "")) };
      case "schedule_create": {
        const s = directTools.scheduleCreate(
          String(args.name ?? "Rotina"),
          String(args.cron ?? "0 9 * * *"),
          String(args.prompt ?? "")
        );
        return { text: `Agendamento criado (${s.id}): "${s.name}" [${s.cron_expr}]` };
      }
      default:
        return { text: `Ferramenta desconhecida: ${tool}` };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { text: `Erro ao executar ${tool}: ${msg}` };
  }
}

export async function runAgentTurn(params: {
  threadId: string;
  userText: string;
  override?: { mode?: ModelConfig["mode"]; provider?: ProviderId; model?: string };
  onScheduleChanged?: () => void;
  interactive?: boolean;
}): Promise<AgentRunOutput> {
  const existing = listMessages(params.threadId);
  if (existing.length === 0) {
    updateThreadTitle(params.threadId, params.userText.slice(0, 56));
  }

  addMessage(params.threadId, "user", params.userText);
  eventBus.setPetState("running", "Pensando...");

  const needsSave = wantsMemorySave(params.userText);
  const needsDelete = wantsMemoryDelete(params.userText);
  const likelyLocalAction = wantsLocalAction(params.userText);
  const canHandleDirectly = !needsSave && !needsDelete;
  const previousUserText = existing.filter(message => message.role === "user").at(-1)?.content ?? "";
  const taskHubContext = Boolean(matchTaskHubRequest(previousUserText) || matchTaskHubControl(previousUserText)
    || /^(?:task|tak|tas)[\s-]*hub$/iu.test(matchOpenAppRequest(previousUserText) ?? ""));
  const taskHubControl = canHandleDirectly ? matchTaskHubControl(params.userText, taskHubContext) : undefined;
  const taskHub = canHandleDirectly && !taskHubControl ? matchTaskHubRequest(params.userText) : undefined;
  const appName = taskHub?.openApp ? "TaskHub" : undefined;
  const searchQuery = matchSearchCommand(params.userText);
  let didSaveMemory = false;
  let didDeleteMemory = false;
  let memoryRetryDone = false;
  let actionRetryDone = false;

  const steps: AgentStepLog[] = [];
  let lastRouted: RoutedResult | null = null;

  const emitStream = (payload: {
    phase: "start" | "streaming" | "tool" | "done";
    content?: string;
    reasoning?: string;
    status?: string;
  }) => {
    eventBus.broadcast({
      type: "chat:stream",
      payload: { threadId: params.threadId, ...payload }
    });
  };

  const recordStep = (tool: string, args: Record<string, unknown>, result: string): void => {
    const step = { tool, args, resultPreview: result.slice(0, 600) };
    steps.push(step);
    eventBus.broadcast({ type: "agent:step", payload: { threadId: params.threadId, step } });
  };

  const completeTurn = (reply: string, routed: RoutedResult | null): AgentRunOutput => {
    emitStream({ phase: "done" });
    eventBus.setPetState("review", "Pronto!");
    addMessage(params.threadId, "assistant", reply, {
      mode: routed?.mode,
      primary: routed?.primary,
      reasoning: routed?.reasoning,
      contributions: routed?.contributions,
      steps
    });
    eventBus.broadcast({ type: "thread:updated", payload: { threadId: params.threadId } });
    setTimeout(() => {
      if (eventBus.getPetState().state === "review") {
        eventBus.setPetState("idle");
      }
    }, 3500);
    return { reply, routed, steps };
  };

  try {
    emitStream({ phase: "start", status: "Processando..." });

    if (searchQuery !== undefined) {
      emitStream({ phase: "tool", status: "Pesquisando na internet..." });
      const { reply, preview, routed } = await runWebSearch(searchQuery);
      if (preview) recordStep("web_search", { query: searchQuery }, preview);
      return completeTurn(reply, routed);
    }

    if (taskHubControl) {
      if (!params.interactive) return completeTurn("Solicite essa ação do TaskHub pelo chat do Null Dot.", null);
      if ("question" in taskHubControl) return completeTurn(taskHubControl.question, null);

      emitStream({ phase: "tool", status: "Executando no TaskHub..." });
      const reply = await runTaskHubControl(taskHubControl);
      const args = "target" in taskHubControl ? { action: taskHubControl.action, target: taskHubControl.target } : { action: taskHubControl.action };
      recordStep("taskhub_control", args, reply);
      return completeTurn(reply, null);
    }

    let appReply: string | undefined;
    if (appName) {
      emitStream({ phase: "tool", status: "Abrindo aplicativo..." });
      appReply = await openDesktopApp(appName);
      recordStep("app_open", { name: appName }, appReply);
    }

    if (taskHub) {
      emitStream({ phase: "tool", status: "Consultando o TaskHub..." });
      const { reply, preview } = readTaskHubRequest(taskHub);
      recordStep("taskhub_list", { period: taskHub.period, countOnly: taskHub.countOnly }, preview);
      return completeTurn(appReply ? `${appReply}\n\n${reply}` : reply, null);
    }

    const recentSlice = existing.slice(-14);
    const history: ChatMessage[] = [
      { role: "system", content: buildSystemPrompt(buildRecentContextBlock(existing)) },
      ...recentSlice.map((m) => ({
        role: m.role as "user" | "assistant" | "system",
        content: m.content
      })),
      { role: "user", content: params.userText }
    ];

    for (let turn = 0; turn < 8; turn++) {
      const missingExpectedMemoryOp =
        (needsSave && !didSaveMemory) || (needsDelete && !didDeleteMemory);
      // Segura a exibição ao vivo enquanto ainda esperamos a chamada obrigatória de memória para evitar piscar resposta alucinada
      const suppressLiveContent = missingExpectedMemoryOp;
      let streamContent = "";
      let streamReasoning = "";
      let lastEmitAt = 0;

      const routed = await routeChat(history, params.override, {
        forceThinking: (memoryRetryDone && missingExpectedMemoryOp) || actionRetryDone ? false : undefined,
        onStream: (delta) => {
          if (delta.reasoning) streamReasoning += delta.reasoning;
          if (delta.content) streamContent += delta.content;

          const now = Date.now();
          if (now - lastEmitAt < 45) return;
          lastEmitAt = now;

          if (suppressLiveContent) {
            emitStream({
              phase: "tool",
              status: "Atualizando memória...",
              reasoning: streamReasoning
            });
            return;
          }

          const preview = extractStreamPreview(streamContent);
          if (preview.isToolCall) {
            emitStream({
              phase: "tool",
              status: "Preparando ferramenta...",
              content: preview.visibleText,
              reasoning: streamReasoning
            });
          } else {
            emitStream({
              phase: "streaming",
              content: preview.visibleText,
              reasoning: streamReasoning
            });
          }
        }
      });
      lastRouted = routed;

      const calls = parseToolCalls(routed.finalContent);
      if (calls.length === 0) {
        // Trava anti-alucinação: se o usuário pediu para salvar/apagar memória e o modelo não chamou a ferramenta, cobra 1 retry guiado
        if (missingExpectedMemoryOp && !memoryRetryDone) {
          memoryRetryDone = true;
          const expectedTools = [
            needsSave && !didSaveMemory ? "`memory_save`" : null,
            needsDelete && !didDeleteMemory ? "`memory_delete`" : null
          ]
            .filter(Boolean)
            .join(" e ");

          emitStream({ phase: "tool", status: "Garantindo gravação na memória...", content: "", reasoning: "" });
          history.push({ role: "assistant", content: routed.finalContent });
          history.push({
            role: "user",
            content: `[SISTEMA] Você respondeu em texto, mas NÃO emitiu o bloco \`\`\`tool\`\`\` para ${expectedTools}. Nada foi gravado ou apagado no SQLite ainda. Emita AGORA SOMENTE o(s) bloco(s) \`\`\`tool\`\`\` com ${expectedTools} contendo exatamente os dados pedidos pelo usuário na conversa.`
          });
          continue;
        }

        // Trava anti-alucinação para ações locais (abrir/fechar programas, abrir/criar/editar arquivos)
        if (
          steps.length === 0 &&
          !actionRetryDone &&
          (looksLikeUnperformedActionReply(routed.finalContent) ||
            (likelyLocalAction && !/\?\s*$/.test(routed.finalContent.trim())))
        ) {
          actionRetryDone = true;
          emitStream({ phase: "tool", status: "Executando ação solicitada...", content: "", reasoning: "" });
          history.push({ role: "assistant", content: routed.finalContent });
          history.push({
            role: "user",
            content: `[SISTEMA] Você respondeu em texto sem emitir nenhum bloco \`\`\`tool\`\`\`, portanto NENHUMA ação foi executada ainda. Use as ferramentas disponíveis (\`app_open\`, \`app_close\`, \`open_path\`, \`fs_find\`, \`fs_read\`, \`fs_write\`, \`fs_edit\`, \`fs_append\`, \`fs_list\`, \`desktop_window\`, \`shell_exec\`) e emita AGORA o bloco \`\`\`tool\`\`\` em JSON válido para cumprir o pedido do usuário (ou faça uma pergunta curta apenas se realmente faltar informação indispensável).`
          });
          continue;
        }

        return completeTurn(routed.finalContent, routed);
      }

      const resultParts: string[] = [];
      let lastImageBase64: string | undefined;

      for (const call of calls) {
        eventBus.setPetState("running", `Usando ${call.tool}...`);
        emitStream({ phase: "tool", status: `Executando ${call.tool}...` });

        const toolResult = await executeToolCall(call.tool, call.args);
        if (call.tool === "memory_save" && !toolResult.text.startsWith("Erro:")) {
          didSaveMemory = true;
        }
        if (call.tool === "memory_delete" && !toolResult.text.startsWith("Erro:")) {
          didDeleteMemory = true;
        }
        if (call.tool === "schedule_create" && params.onScheduleChanged) {
          params.onScheduleChanged();
        }
        if (toolResult.imageBase64) {
          lastImageBase64 = toolResult.imageBase64;
        }

        recordStep(call.tool, call.args, toolResult.text);
        resultParts.push(`[RESULTADO DA FERRAMENTA ${call.tool}]\n${toolResult.text.slice(0, 8000)}`);
      }

      history.push({ role: "assistant", content: routed.finalContent });
      history.push({
        role: "user",
        content: `${resultParts.join("\n\n")}\n\nContinue com outra ferramenta se ainda faltar alguma etapa, ou entregue a resposta final clara ao usuário.`,
        imageBase64: lastImageBase64,
        imageMimeType: lastImageBase64 ? "image/png" : undefined
      });
    }

    const fallbackReply = lastRouted?.finalContent ?? "Limite de passos atingido na execução.";
    emitStream({ phase: "done" });
    addMessage(params.threadId, "assistant", fallbackReply, { steps });
    eventBus.setPetState("idle");
    return {
      reply: fallbackReply,
      routed: lastRouted ?? {
        mode: "manual",
        finalContent: fallbackReply,
        primary: { provider: "bonsai-local", model: "ternary-bonsai-2-9b", latencyMs: 0 }
      },
      steps
    };
  } catch (err) {
    emitStream({ phase: "done" });
    const message = err instanceof Error ? err.message : String(err);
    eventBus.setPetState("failed", "Ops! Erro");
    addMessage(params.threadId, "assistant", `Erro ao executar: ${message}`, { error: true, steps });
    eventBus.broadcast({ type: "thread:updated", payload: { threadId: params.threadId } });
    setTimeout(() => {
      if (eventBus.getPetState().state === "failed") {
        eventBus.setPetState("idle");
      }
    }, 5000);
    throw err;
  } finally {
    if (!taskHub && !taskHubControl) await finishBonsaiTurnIfImmediate();
  }
}
