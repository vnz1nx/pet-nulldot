import { request } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { openDesktopApp } from "./applications.js";

interface TaskPatch {
  title?: string;
  notes?: string;
  dueDate?: string | null;
  dueTime?: string | null;
  priority?: "low" | "medium" | "high";
}

type TaskHubCommand =
  | { action: "close" | "quit" }
  | { action: "openTask" | "complete" | "reopen"; target: string }
  | { action: "edit"; target: string; patch: TaskPatch };

type TaskHubControl = TaskHubCommand | { question: string };

const appName = /\b(?:task|tak|tas)[\s-]*hub\b/iu;
const reference = '(?:"[^"\n]+"|“[^”\n]+”|[^\n]+?)';
const field = "t[ií]tulo|nome|descri[cç][aã]o|observa[cç][oõ]es|notas|hor[aá]rio|hora|data|prazo|prioridade";
const editVerb = "edit[ae]r?|alter[ae]r?|mud[ae]r?|troqu[e]|troca|defin[ae]";
const fieldFirst = new RegExp(`^(?:${editVerb})\\s+(?:(?:o|a|as)\\s+)?(${field})\\s+(?:da\\s+tarefa|de)\\s+(${reference})\\s+(?:para|por|como)\\s+(.+)$`, "isu");
const editWithFields = new RegExp(`^(?:${editVerb})\\s+(?:a\\s+)?tarefa\\s+(${reference})\\s*:\\s*(.+)$`, "isu");
const namedChange = new RegExp(`^(${field})\\s*(?:(?:para|por|como)\\s+|[:=]\\s*)?(.+)$`, "isu");
const changeBoundary = new RegExp(`[,;]\\s*(?=(?:${field})\\b)`, "iu");

function normalize(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
}

function unquote(text: string): string {
  return text.trim().replace(/^"([\s\S]*)"$|^“([\s\S]*)”$/u, (_, straight, curly) => straight ?? curly).trim();
}

function targetFrom(text: string): string {
  return unquote(text.replace(/^(?:chamad[ao]|com (?:o )?id|id)\s+/iu, ""));
}

function parseTime(input: string): string | null | undefined {
  if (/^(?:sem hor[aá]rio|nenhum)$/iu.test(input)) return null;
  const match = /^(\d{1,2})(?::([0-5]\d)|h(?:([0-5]\d))?)$/iu.exec(input);
  if (!match || Number(match[1]) > 23) return;
  return `${match[1].padStart(2, "0")}:${match[2] ?? match[3] ?? "00"}`;
}

function parseDate(input: string, now: Date): string | null | undefined {
  const value = normalize(input);
  if (/^(?:sem (?:data|prazo)|nenhuma)$/.test(value)) return null;
  if (value === "hoje" || value === "amanha") {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + Number(value === "amanha"));
    return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
  }
  const date = /^\d{2}\/\d{2}\/\d{4}$/.test(value) ? value.split("/").reverse().join("-") : value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) return date;
}

function parseChange(label: string, raw: string, now: Date): TaskPatch | undefined {
  const rawValue = raw.trim();
  if (/^["“]/u.test(rawValue) && !/^(?:"[^"]*"|“[^”]*”)$/su.test(rawValue)) return;
  const value = unquote(raw);
  switch (normalize(label)) {
    case "titulo": case "nome": return value ? { title: value } : undefined;
    case "descricao": case "observacoes": case "notas": return { notes: value };
    case "horario": case "hora": {
      const dueTime = parseTime(value);
      return dueTime === undefined ? undefined : { dueTime };
    }
    case "data": case "prazo": {
      const [date, time] = value.split(/\s+[àa]s\s+/iu);
      const dueDate = parseDate(date, now);
      const dueTime = time ? parseTime(time) : undefined;
      if (dueDate === undefined || (time && dueTime === undefined)) return;
      return { dueDate, ...(dueTime === undefined ? {} : { dueTime }) };
    }
    case "prioridade": {
      const priority = normalize(value);
      if (priority === "baixa") return { priority: "low" };
      if (priority === "media") return { priority: "medium" };
      if (priority === "alta") return { priority: "high" };
    }
  }
}

function parseChanges(text: string, now: Date): TaskPatch | undefined {
  const parts = text.split(/("[^"\n]*"|“[^”\n]*”)/u);
  const changes = parts.map((part, index) => index % 2 ? part : part.replace(new RegExp(changeBoundary, "giu"), "\u0000")).join("").split("\u0000");
  const patch: TaskPatch = {};
  for (const change of changes) {
    const parsed = namedChange.exec(change.trim());
    const fields = parsed && parseChange(parsed[1], parsed[2], now);
    if (!fields || Object.keys(fields).some(key => Object.hasOwn(patch, key))) return;
    Object.assign(patch, fields);
  }
  return patch;
}

export function matchTaskHubControl(text: string, taskHubContext = false, now = new Date()): TaskHubControl | undefined {
  const requestText = text.trim().replace(/^(?:(?:olha|ok|por favor|(?:voc[eê]\s+)?pode|poderia|consegue)[\s,:!.]+)+/iu, "");
  const parts = requestText.split(/("[^"\n]*"|“[^”\n]*”)/u);
  const mentioned = parts.some((part, index) => index % 2 === 0 && appName.test(part));
  if (!mentioned && !taskHubContext) return;

  const appControl = /^(feche|fecha|fechar|encerre|encerra|encerrar|saia d[oa]|sair d[oa])\s+(?:(?:o|a)\s+)?(?:(?:app|programa|aplicativo|janela d[oa])\s+)?(?:task|tak|tas)[\s-]*hub[.!?]*$/iu.exec(requestText);
  if (appControl) return { action: /^fech/i.test(appControl[1]) ? "close" : "quit" };

  const clean = parts.map((part, index) => index % 2 ? part : part.replace(/\s+(?:no|do|na|da|em)\s+(?:(?:app|programa|aplicativo)\s+)?(?:task|tak|tas)[\s-]*hub\b(?=\s*(?:$|[,.!?:]|para\b|como\b))/giu, "")).join("").trim().replace(/[.!?]+$/u, "");
  const detail = /^(?:abra|abre|abrir|mostre|mostra|mostrar)\s+(?:a\s+)?tarefa\s+(.+)$/isu.exec(clean);
  if (detail) return { action: "openTask", target: targetFrom(detail[1]) };

  const mark = /^(?:marque|marca|marcar)\s+(?:a\s+)?tarefa\s+(.+?)\s+como\s+(conclu[ií]da|feita|pendente|n[aã]o conclu[ií]da)$/isu.exec(clean);
  if (mark) return { action: /^(?:pendente|n[aã]o)/iu.test(mark[2]) ? "reopen" : "complete", target: targetFrom(mark[1]) };
  const status = /^(conclua|conclui|concluir|finaliz[ae]r?|reabra|reabre|reabrir)\s+(?:a\s+)?tarefa\s+(.+)$/isu.exec(clean);
  if (status) return { action: /^reab/i.test(status[1]) ? "reopen" : "complete", target: targetFrom(status[2]) };

  const byField = fieldFirst.exec(clean);
  const renameOrReschedule = new RegExp(`^(renomeie|renomeia|renomear|reagend[ae]r?)\\s+(?:a\\s+)?tarefa\\s+(${reference})\\s+para\\s+(.+)$`, "isu").exec(clean);
  const edits = editWithFields.exec(clean);
  if (byField || renameOrReschedule || edits) {
    const target = targetFrom(byField?.[2] ?? renameOrReschedule?.[2] ?? edits![1]);
    const patch = byField ? parseChange(byField[1], byField[3], now)
      : renameOrReschedule ? parseChange(/^renome/i.test(renameOrReschedule[1]) ? "título" : "data", renameOrReschedule[3], now)
        : parseChanges(edits![2], now);
    if (target && patch) return { action: "edit", target, patch };
    return { question: `Qual é o novo valor para “${target}”? Você pode informar título, data, horário, prioridade ou observações.` };
  }
  if (new RegExp(`^(?:${editVerb}|renomei[ae]|renomear|reagend[ae]r?|marque|marca|marcar|conclu[ai]r?|finaliz[ae]r?|reabra|reabre|reabrir)\\b`, "iu").test(clean)
    && /\btarefas?\b/iu.test(clean)) {
    return { question: 'Qual tarefa você quer alterar no TaskHub e qual deve ser o novo valor? Você pode indicar título, data, horário, prioridade, observações ou status.' };
  }
}

export interface TaskHubControlResult {
  ok: boolean;
  message: string;
}

function sendCommandResult(command: TaskHubCommand): Promise<TaskHubControlResult> {
  const runtime = process.env.XDG_RUNTIME_DIR || path.join("/run/user", String(process.getuid?.()));
  const body = JSON.stringify(command);
  return new Promise((resolve, reject) => {
    const req = request({
      socketPath: path.join(runtime, "taskhub-control", "commands.sock"),
      path: "/command", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }
    }, response => {
      const chunks: Buffer[] = [];
      response.on("data", chunk => chunks.push(Buffer.from(chunk)));
      response.on("error", reject);
      response.on("end", () => {
        try {
          const decoded = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { ok?: boolean; message?: string };
          if (typeof decoded.message !== "string") throw new Error("Resposta inválida do TaskHub.");
          const ok = typeof decoded.ok === "boolean"
            ? decoded.ok
            : (response.statusCode ?? 500) >= 200 && (response.statusCode ?? 500) < 300;
          resolve({ ok, message: decoded.message });
        } catch (error) { reject(error); }
      });
    });
    req.on("error", reject);
    req.setTimeout(4500, () => req.destroy(new Error("O TaskHub não confirmou a ação.")));
    req.end(body);
  });
}

export async function runTaskHubControlResult(command: TaskHubCommand): Promise<TaskHubControlResult> {
  const unavailable = (error: unknown) => ["ENOENT", "ECONNREFUSED"].includes((error as NodeJS.ErrnoException)?.code ?? "");
  try {
    return await sendCommandResult(command);
  } catch (error) {
    if (!unavailable(error)) return { ok: false, message: "O TaskHub não confirmou a ação. Confira o estado da tarefa antes de repetir o pedido." };
    if (command.action === "close" || command.action === "quit") return { ok: false, message: "Não encontrei uma instância do TaskHub com o controle local ativo." };
  }

  const opened = await openDesktopApp("TaskHub");
  if (!opened.startsWith("Abri ")) return { ok: false, message: opened };
  for (let attempt = 0; attempt < 20; attempt++) {
    await delay(250);
    try { return await sendCommandResult(command); }
    catch (error) {
      if (!unavailable(error)) return { ok: false, message: "O TaskHub não confirmou a ação. Confira o estado da tarefa antes de repetir o pedido." };
    }
  }
  return { ok: false, message: "Abri o TaskHub, mas o controle local ainda não respondeu." };
}

export async function runTaskHubControl(command: TaskHubCommand): Promise<string> {
  const result = await runTaskHubControlResult(command);
  return result.message;
}

export async function completeTaskHubTask(taskId: string): Promise<TaskHubControlResult> {
  const cleanId = taskId.trim();
  if (!cleanId) return { ok: false, message: "Informe o ID da tarefa para concluir no TaskHub." };
  return runTaskHubControlResult({ action: "complete", target: cleanId });
}
