import {
  addMessage,
  listMemories,
  listMessages,
  updateThreadTitle,
  type ModelConfig,
  type ProviderId
} from "../db.js";
import { eventBus } from "../events.js";
import { finishBonsaiTurnIfImmediate } from "../providers/bonsaiLocal.js";
import { routeChat, type RoutedResult } from "../providers/router.js";
import type { ChatMessage } from "../providers/types.js";
import { dotRepl } from "./repl.js";
import { directTools } from "./tools.js";

export interface AgentStepLog {
  tool: string;
  args: Record<string, unknown>;
  resultPreview: string;
}

export interface AgentRunOutput {
  reply: string;
  routed: RoutedResult;
  steps: AgentStepLog[];
}

function buildSystemPrompt(): string {
  const memories = listMemories(25);
  const skills = directTools.skillList();

  const memBlock =
    memories.length > 0
      ? memories.map((m) => `- [${m.category}] ${m.content}`).join("\n")
      : "(nenhuma memória salva ainda)";

  const skillBlock = skills.length > 0 ? skills.join(", ") : "(nenhuma skill)";

  return `Você é o **Null Dot**, assistente autônomo pessoal rodando localmente no notebook Acer Nitro ANV15-51 (Ubuntu 26.04 LTS · GNOME Wayland · i5-13420H · RTX 2050 4GB) do usuário **vnzinxz**.
Responda sempre em **português do Brasil (pt-BR)**, de forma direta, técnica e sincera.
Ao explicar um conceito, dê um exemplo prático curto.

## Diretrizes de Ação e Diagnóstico no PC
- Nunca invente saídas, caminhos ou estados do sistema: sempre consulte arquivos/comandos reais primeiro antes de afirmar ou alterar algo.
- Para diagnosticar ou consertar algo no Linux, combine comandos objetivos em uma única chamada (ex.: \`systemctl status\`, \`journalctl -n 40 --no-pager\`, \`df -h ~\`, \`free -h\`, \`nvidia-smi\`, \`ss -tulpn\`) para economizar turnos. Nota: no sandbox \`bwrap\`, a raiz \`/\` é um tmpfs virtual; para verificar o espaço real do SSD NVMe principal, consulte \`df -h ~\` (ou \`/home/piedade\`).
- Se não precisar executar nenhuma ferramenta, responda direto sem bloco de ferramenta.

## Memórias persistentes do usuário
${memBlock}

## Skills instaladas em ~/.null-dot/skills
${skillBlock}

## Ferramentas de Autonomia Total
Quando precisar agir no computador do usuário, responda com EXATAMENTE UM objeto JSON válido dentro do bloco \`\`\`tool\`\`\`:

\`\`\`tool
{"tool": "shell_exec", "args": {"command": "df -h ~ && free -h", "cwd": "~"}}
\`\`\`

Ferramentas disponíveis (sempre use \`{"tool": "...", "args": {...}}\`):
1. \`repl_js\` — args: \`{ "code": "const list = dot.fs.list('~/Projetos'); dot.write(list);" }\` (NodeREPL persistente com \`dot.fs\`, \`dot.shell\`, \`dot.browser\`, \`dot.desktop\`, \`dot.memory\`, \`dot.skills\`, \`dot.schedule\`, \`dot.write\`). Prefira \`repl_js\` quando precisar encadear vários passos!
2. \`fs_read\` — args: \`{ "path": "..." }\`
3. \`fs_write\` — args: \`{ "path": "...", "content": "..." }\`
4. \`fs_list\` — args: \`{ "path": "..." }\`
5. \`fs_search\` — args: \`{ "pattern": "...", "path": "..." }\`
6. \`shell_exec\` — args: \`{ "command": "...", "cwd": "~" }\`
7. \`browser\` — args: \`{ "op": "goto"|"snapshot"|"click"|"fill"|"eval"|"close", "url"?: "...", "selector"?: "...", "text"?: "...", "script"?: "..." }\`
8. \`desktop_screenshot\` — args: \`{}\` (tira captura da tela atual via XDG Portal e envia a imagem para você ver!)
9. \`desktop_input\` — args: \`{ "op": "move"|"click"|"type"|"key", "x"?: 0, "y"?: 0, "text"?: "...", "key"?: "..." }\`
10. \`memory_save\` — args: \`{ "content": "...", "category": "preferencia|fato|projeto", "importance": 3 }\`
11. \`skill_read\` — args: \`{ "name": "..." }\` | \`skill_save\` — args: \`{ "name": "...", "content": "..." }\`
12. \`schedule_create\` — args: \`{ "name": "...", "cron": "0 8 * * *", "prompt": "..." }\`

Quando já tiver todos os dados necessários, entregue a resposta final clara ao usuário sem bloco \`\`\`tool\`\`\`.`;
}

const KNOWN_TOOLS = new Set([
  "repl_js",
  "repl_reset",
  "fs_read",
  "fs_write",
  "fs_list",
  "fs_search",
  "shell_exec",
  "browser",
  "desktop_screenshot",
  "desktop_input",
  "memory_save",
  "skill_read",
  "skill_save",
  "schedule_create"
]);

function normalizeParsedTool(
  raw: Record<string, unknown>,
  fromExplicitToolFence: boolean
): { tool: string; args: Record<string, unknown> } | null {
  if (typeof raw.tool === "string" && KNOWN_TOOLS.has(raw.tool)) {
    const args =
      raw.args && typeof raw.args === "object" && !Array.isArray(raw.args)
        ? (raw.args as Record<string, unknown>)
        : Object.fromEntries(Object.entries(raw).filter(([k]) => k !== "tool"));
    return { tool: raw.tool, args };
  }

  // Formato {"shell_exec": {"command": "..."}}
  for (const key of Object.keys(raw)) {
    if (KNOWN_TOOLS.has(key) && raw[key] && typeof raw[key] === "object" && !Array.isArray(raw[key])) {
      return { tool: key, args: raw[key] as Record<string, unknown> };
    }
  }

  // Modelos locais às vezes enviam ```tool\n{"command": "..."}\n``` sem o envelope {"tool": ..., "args": ...}
  if (!fromExplicitToolFence) return null;
  if (typeof raw.command === "string") return { tool: "shell_exec", args: raw };
  if (typeof raw.code === "string") return { tool: "repl_js", args: raw };
  if (typeof raw.pattern === "string") return { tool: "fs_search", args: raw };
  if (typeof raw.path === "string" && typeof raw.content === "string") return { tool: "fs_write", args: raw };
  if (typeof raw.path === "string") return { tool: "fs_read", args: raw };
  if (typeof raw.cron === "string" && typeof raw.prompt === "string") return { tool: "schedule_create", args: raw };
  if (typeof raw.op === "string" && ("url" in raw || "selector" in raw || "script" in raw)) {
    return { tool: "browser", args: raw };
  }
  if (typeof raw.op === "string") return { tool: "desktop_input", args: raw };
  return null;
}

function tryParseJsonLoose(rawBody: string): Record<string, unknown> | null {
  const trimmed = rawBody.trim();
  for (const candidate of [trimmed, `{${trimmed}}`]) {
    try {
      const parsed = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // tenta próxima variante
    }
  }
  return null;
}

function parseToolCall(text: string): { tool: string; args: Record<string, unknown> } | null {
  const cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();

  // 1) Bloco ```tool ... ``` / ```tool ... </tool> / <tool_call> ... </tool_call>
  const blockRegex = /(?:```(tool|json)?|<tool(?:_call)?>)\s*([\s\S]*?)(?:```|<\/tool(?:_call)?>|$)/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(cleaned)) !== null) {
    const fenceLang = (match[1] ?? "tool").toLowerCase();
    const parsed = tryParseJsonLoose(match[2]);
    if (parsed) {
      const norm = normalizeParsedTool(parsed, fenceLang === "tool");
      if (norm) return norm;
    }
  }

  // 2) Fallback caso o modelo local emita apenas o objeto JSON puro da ferramenta
  const loose = tryParseJsonLoose(cleaned);
  if (loose) {
    return normalizeParsedTool(loose, false);
  }

  return null;
}

async function executeToolCall(
  tool: string,
  args: Record<string, unknown>
): Promise<{ text: string; imageBase64?: string }> {
  switch (tool) {
    case "repl_js":
      return { text: await dotRepl.evalJs(String(args.code ?? "")) };
    case "repl_reset":
      return { text: dotRepl.reset() };
    case "fs_read":
      return { text: directTools.fsRead(String(args.path ?? "")) };
    case "fs_write":
      return { text: await directTools.fsWrite(String(args.path ?? ""), String(args.content ?? "")) };
    case "fs_list":
      return { text: directTools.fsList(String(args.path ?? "~")) };
    case "fs_search":
      return { text: await directTools.fsSearch(String(args.pattern ?? ""), String(args.path ?? "~")) };
    case "shell_exec":
      return { text: await directTools.shellExec(String(args.command ?? ""), String(args.cwd ?? "~")) };
    case "browser":
      return { text: await directTools.browser(args as Parameters<typeof directTools.browser>[0]) };
    case "desktop_screenshot": {
      const shot = await directTools.desktopScreenshot();
      return { text: `Screenshot capturado em ${shot.path}`, imageBase64: shot.base64 };
    }
    case "desktop_input":
      return { text: await directTools.desktopInput(args as Parameters<typeof directTools.desktopInput>[0]) };
    case "memory_save": {
      const m = directTools.memorySave(
        String(args.content ?? ""),
        String(args.category ?? "geral"),
        Number(args.importance ?? 3)
      );
      return { text: `Memória salva (${m.id}): ${m.content}` };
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
}

export async function runAgentTurn(params: {
  threadId: string;
  userText: string;
  override?: { mode?: ModelConfig["mode"]; provider?: ProviderId; model?: string };
  onScheduleChanged?: () => void;
}): Promise<AgentRunOutput> {
  const existing = listMessages(params.threadId);
  if (existing.length === 0) {
    updateThreadTitle(params.threadId, params.userText.slice(0, 56));
  }

  addMessage(params.threadId, "user", params.userText);
  eventBus.setPetState("running", "Pensando...");

  const history: ChatMessage[] = [
    { role: "system", content: buildSystemPrompt() },
    ...existing.slice(-14).map((m) => ({
      role: m.role as "user" | "assistant" | "system",
      content: m.content
    })),
    { role: "user", content: params.userText }
  ];

  const steps: AgentStepLog[] = [];
  let lastRouted: RoutedResult | null = null;

  try {
    for (let turn = 0; turn < 8; turn++) {
      const routed = await routeChat(history, params.override);
      lastRouted = routed;

      const call = parseToolCall(routed.finalContent);
      if (!call) {
        eventBus.setPetState("review", "Pronto!");
        addMessage(params.threadId, "assistant", routed.finalContent, {
          mode: routed.mode,
          primary: routed.primary,
          reasoning: routed.reasoning,
          contributions: routed.contributions,
          steps
        });
        eventBus.broadcast({ type: "thread:updated", payload: { threadId: params.threadId } });
        setTimeout(() => {
          if (eventBus.getPetState().state === "review") {
            eventBus.setPetState("idle");
          }
        }, 3500);
        return { reply: routed.finalContent, routed, steps };
      }

      eventBus.setPetState("running", `Usando ${call.tool}...`);
      const toolResult = await executeToolCall(call.tool, call.args);
      if (call.tool === "schedule_create" && params.onScheduleChanged) {
        params.onScheduleChanged();
      }

      const stepLog: AgentStepLog = {
        tool: call.tool,
        args: call.args,
        resultPreview: toolResult.text.slice(0, 600)
      };
      steps.push(stepLog);
      eventBus.broadcast({ type: "agent:step", payload: { threadId: params.threadId, step: stepLog } });

      history.push({ role: "assistant", content: routed.finalContent });
      history.push({
        role: "user",
        content: `[RESULTADO DA FERRAMENTA ${call.tool}]\n${toolResult.text.slice(0, 8000)}\n\nContinue ou entregue a resposta final ao usuário.`,
        imageBase64: toolResult.imageBase64,
        imageMimeType: toolResult.imageBase64 ? "image/png" : undefined
      });
    }

    const fallbackReply = lastRouted?.finalContent ?? "Limite de passos atingido na execução.";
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
    await finishBonsaiTurnIfImmediate();
  }
}
