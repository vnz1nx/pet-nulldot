import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { listMemories, type MemoryRecord } from "../db.js";
import type {
  PetIdentity,
  TaskHubDueGroup,
  TaskHubSnapshot,
  TaskHubSummary,
  TaskReminder,
  TaskReminderKind
} from "./types.js";

export const TASKHUB_DB_PATH = path.join(os.homedir(), ".config", "task-hub", "taskhub.db");

const DEFAULT_IDENTITY: PetIdentity = {
  userName: "vnzinxz",
  petName: "Null Dot"
};

interface RawTaskRow {
  id: string;
  title: string;
  notes: string | null;
  priority: string | null;
  due_date: string | null;
  due_time: string | null;
  starred: number | null;
  snoozed_until: string | null;
  project_name: string | null;
}

const CAVERNA_PATTERN =
  /modo\s+caverna|caverna|bloco\s+sagrado|bloco\s+de\s+ouro|fechamento\s+da\s+semana|b[oô]nus\s+almo[cç]o\s+tce|\bs\d+\s+(?:seg|ter|qua|qui|sex|s[aá]b|dom)\b/i;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toLocalDateIso(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function addDays(base: Date, days: number): Date {
  const copy = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  copy.setDate(copy.getDate() + days);
  return copy;
}

function parseIsoDateParts(iso: string): { year: number; month: number; day: number } | null {
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

/**
 * Formata YYYY-MM-DD para rótulo natural em pt-BR ("hoje", "amanhã", "ontem", "02/12", "17/01/2027").
 */
export function formatPtBrDateLabel(dueDate: string, now = new Date()): string {
  const todayIso = toLocalDateIso(now);
  const tomorrowIso = toLocalDateIso(addDays(now, 1));
  const yesterdayIso = toLocalDateIso(addDays(now, -1));

  if (dueDate === todayIso) return "hoje";
  if (dueDate === tomorrowIso) return "amanhã";
  if (dueDate === yesterdayIso) return "ontem";

  const parts = parseIsoDateParts(dueDate);
  if (!parts) return dueDate;

  const ddmm = `${pad2(parts.day)}/${pad2(parts.month)}`;
  return parts.year === now.getFullYear() ? ddmm : `${ddmm}/${parts.year}`;
}

function formatDueLabel(dueDate: string | null, dueTime: string | null, todayIso: string, now: Date): string | undefined {
  if (!dueDate) return undefined;
  const dateLabel = formatPtBrDateLabel(dueDate, now);
  const timeClean = dueTime?.trim() || "";
  if (dueDate < todayIso) {
    if (dateLabel === "ontem") {
      return timeClean ? `ontem às ${timeClean}` : "ontem";
    }
    return `atrasada (${dateLabel})`;
  }
  return timeClean ? `${dateLabel} às ${timeClean}` : dateLabel;
}

function isCavernaTask(row: RawTaskRow): boolean {
  const text = `${row.title} ${row.notes ?? ""}`;
  if (CAVERNA_PATTERN.test(text)) return true;
  if ((row.project_name ?? "").toUpperCase() === "TCE" && /tce|quest[oõ]es|simulado|caderno/i.test(text)) {
    return true;
  }
  return false;
}

function classifyTask(row: RawTaskRow, todayIso: string): TaskReminderKind {
  const due = row.due_date?.trim() || null;
  if (due === todayIso && isCavernaTask(row)) return "caverna";
  if (due && due < todayIso) return "overdue";
  if (due === todayIso) return "today";
  return "upcoming";
}

function priorityWeight(priority: string | null): number {
  switch ((priority ?? "").toLowerCase()) {
    case "urgent":
    case "critical":
      return 4;
    case "high":
      return 3;
    case "medium":
      return 2;
    case "low":
      return 1;
    default:
      return 1;
  }
}

function isSnoozed(snoozedUntil: string | null, nowMs: number): boolean {
  if (!snoozedUntil) return false;
  const parsed = Date.parse(snoozedUntil);
  return Number.isFinite(parsed) && parsed > nowMs;
}

function emptySummary(available: boolean): TaskHubSummary {
  return {
    available,
    totalPending: 0,
    overdueCount: 0,
    todayCount: 0,
    cavernaCount: 0,
    upcomingCount: 0,
    dueGroups: []
  };
}

function buildHeadline(summary: TaskHubSummary): string | undefined {
  if (!summary.available || summary.totalPending === 0) return undefined;
  if (summary.todayCount > 0) {
    const plural = summary.todayCount === 1 ? "tarefa vence" : "tarefas vencem";
    return `${summary.todayCount} ${plural} hoje`;
  }
  if (summary.nextDueDateLabel && summary.nextDueCount && summary.nextDueCount > 0) {
    const plural = summary.nextDueCount === 1 ? "tarefa vence" : "tarefas vencem";
    const prep = summary.nextDueDateLabel === "amanhã" || summary.nextDueDateLabel === "hoje" ? "" : "dia ";
    return `${summary.nextDueCount} ${plural} ${prep}${summary.nextDueDateLabel}`;
  }
  if (summary.overdueCount > 0) {
    const plural = summary.overdueCount === 1 ? "tarefa atrasada" : "tarefas atrasadas";
    return `${summary.overdueCount} ${plural} pendente${summary.overdueCount === 1 ? "" : "s"}`;
  }
  return `${summary.totalPending} tarefa${summary.totalPending === 1 ? "" : "s"} pendente${summary.totalPending === 1 ? "" : "s"}`;
}

/**
 * Lê o banco SQLite do TaskHub em modo ESTRITAMENTE SOMENTE LEITURA (readOnly: true).
 * Nunca modifica ~/.config/task-hub/taskhub.db e nunca lança exceção se o arquivo não existir.
 */
export function getTaskHubSnapshot(options?: {
  dbPath?: string;
  limit?: number;
  now?: Date;
}): TaskHubSnapshot {
  const dbPath = options?.dbPath || TASKHUB_DB_PATH;
  const limit = Math.max(1, Math.min(50, options?.limit ?? 12));
  const now = options?.now ?? new Date();
  const nowMs = now.getTime();
  const todayIso = toLocalDateIso(now);
  const nowTimeStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`;

  if (!fs.existsSync(dbPath)) {
    return {
      fetchedAt: nowMs,
      dbPath,
      available: false,
      reminders: [],
      summary: emptySummary(false)
    };
  }

  let db: DatabaseSync | null = null;
  try {
    // Abertura estritamente read-only: nunca cria, altera nem executa escrita no TaskHub
    db = new DatabaseSync(dbPath, { readOnly: true });

    const tableCheck = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tasks'")
      .get() as { name?: string } | undefined;
    if (!tableCheck?.name) {
      return {
        fetchedAt: nowMs,
        dbPath,
        available: false,
        reminders: [],
        summary: emptySummary(false)
      };
    }

    const hasProjectsTable = Boolean(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'projects'")
        .get()
    );

    const query = hasProjectsTable
      ? `
        SELECT
          t.id,
          t.title,
          t.notes,
          t.priority,
          t.due_date,
          t.due_time,
          t.starred,
          t.snoozed_until,
          p.name AS project_name
        FROM tasks t
        LEFT JOIN projects p ON p.id = t.project_id
        WHERE COALESCE(t.completed, 0) = 0
        ORDER BY COALESCE(t.due_date, '9999-99-99') ASC, COALESCE(t.due_time, '99:99') ASC
        LIMIT 250
      `
      : `
        SELECT
          t.id,
          t.title,
          t.notes,
          t.priority,
          t.due_date,
          t.due_time,
          t.starred,
          t.snoozed_until,
          NULL AS project_name
        FROM tasks t
        WHERE COALESCE(t.completed, 0) = 0
        ORDER BY COALESCE(t.due_date, '9999-99-99') ASC, COALESCE(t.due_time, '99:99') ASC
        LIMIT 250
      `;

    const rawRows = db.prepare(query).all() as unknown as RawTaskRow[];
    const activeRows = rawRows.filter((r) => r.title?.trim() && !isSnoozed(r.snoozed_until, nowMs));

    let overdueCount = 0;
    let todayCount = 0;
    let cavernaCount = 0;
    let upcomingCount = 0;

    const groupsMap = new Map<string, TaskHubDueGroup>();

    interface ScoredReminder {
      reminder: TaskReminder;
      score: number;
      sortDate: string;
      sortTime: string;
    }

    const scored: ScoredReminder[] = [];

    for (const row of activeRows) {
      const dueDate = row.due_date?.trim() || undefined;
      const dueTime = row.due_time?.trim() || undefined;
      const kind = classifyTask(row, todayIso);

      if (dueDate) {
        if (dueDate < todayIso) overdueCount += 1;
        else if (dueDate === todayIso) todayCount += 1;
        else upcomingCount += 1;

        let group = groupsMap.get(dueDate);
        if (!group) {
          group = {
            dueDate,
            dueDateLabel: formatPtBrDateLabel(dueDate, now),
            count: 0,
            titles: []
          };
          groupsMap.set(dueDate, group);
        }
        group.count += 1;
        if (group.titles.length < 5) {
          group.titles.push(row.title.trim());
        }
      }

      if (kind === "caverna") {
        cavernaCount += 1;
      }

      const reminder: TaskReminder = {
        id: row.id,
        title: row.title.trim(),
        project: row.project_name?.trim() || undefined,
        dueLabel: formatDueLabel(dueDate ?? null, dueTime ?? null, todayIso, now),
        dueDate,
        dueTime,
        priority: row.priority?.trim() || undefined,
        starred: Boolean(row.starred),
        kind
      };

      // Score prioriza blocos/tarefas de hoje próximas ao horário atual, depois atrasadas relevantes e próximas
      let score = priorityWeight(row.priority) * 10 + (row.starred ? 14 : 0);
      if (kind === "caverna") {
        score += 120;
        if (dueTime && dueTime >= nowTimeStr) score += 20;
      } else if (kind === "today") {
        score += 105;
        if (dueTime && dueTime >= nowTimeStr) score += 18;
      } else if (kind === "overdue") {
        score += 75;
        // Atrasadas mais recentes têm prioridade maior que muito antigas
        if (dueDate && dueDate >= toLocalDateIso(addDays(now, -3))) score += 15;
      } else if (dueDate) {
        const next7Iso = toLocalDateIso(addDays(now, 7));
        score += dueDate <= next7Iso ? 55 : 25;
      } else {
        score += 10;
      }

      scored.push({
        reminder,
        score,
        sortDate: dueDate ?? "9999-99-99",
        sortTime: dueTime ?? "99:99"
      });
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.sortDate !== b.sortDate) return a.sortDate.localeCompare(b.sortDate);
      return a.sortTime.localeCompare(b.sortTime);
    });

    const allGroups = Array.from(groupsMap.values()).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
    // Mantém primeiro grupos de hoje/futuro próximo, e também os atrasados mais recentes
    const futureOrTodayGroups = allGroups.filter((g) => g.dueDate >= todayIso);
    const overdueGroups = allGroups.filter((g) => g.dueDate < todayIso);
    const orderedGroups = [...futureOrTodayGroups.slice(0, 6), ...overdueGroups.slice(-3)];

    const nextGroup = futureOrTodayGroups[0] ?? overdueGroups[overdueGroups.length - 1];

    const summary: TaskHubSummary = {
      available: true,
      totalPending: activeRows.length,
      overdueCount,
      todayCount,
      cavernaCount,
      upcomingCount,
      nextDueDate: nextGroup?.dueDate,
      nextDueDateLabel: nextGroup?.dueDateLabel,
      nextDueCount: nextGroup?.count,
      dueGroups: orderedGroups
    };
    summary.headline = buildHeadline(summary);

    return {
      fetchedAt: nowMs,
      dbPath,
      available: true,
      reminders: scored.slice(0, limit).map((s) => s.reminder),
      summary
    };
  } catch {
    return {
      fetchedAt: nowMs,
      dbPath,
      available: false,
      reminders: [],
      summary: emptySummary(false)
    };
  } finally {
    if (db) {
      try {
        db.close();
      } catch {
        // ignora erro ao fechar handle read-only
      }
    }
  }
}

/**
 * Atalho compatível que retorna apenas a lista priorizada de lembretes do TaskHub (somente leitura).
 */
export function getTaskHubReminders(limit = 12, dbPath?: string): TaskReminder[] {
  return getTaskHubSnapshot({ limit, dbPath }).reminders;
}

function cleanExtractedName(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .trim()
    .replace(/^["'`«»]+|["'`«».,;:!?()[\]{}]+$/g, "")
    .trim();
  if (cleaned.length < 2 || cleaned.length > 28) return undefined;
  // Evita capturar palavras genéricas como "o", "de", "que", "um"
  if (/^(?:o|a|os|as|de|do|da|um|uma|que|como|sim|nao|não|ele|ela|voce|você)$/i.test(cleaned)) {
    return undefined;
  }
  return cleaned;
}

const USER_NAME_PATTERNS: RegExp[] = [
  /usu[aá]rio\s+(?:se\s+chama|[eé])\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,28})/i,
  /nome\s+do\s+usu[aá]rio\s*(?:[eé]|[:=-])\s*([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,28})/i,
  /meu\s+nome\s+[eé]\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,28})/i,
  /chame(?:\s+o\s+usu[aá]rio|\s+ele|\s+me)?\s+de\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,28})/i
];

const PET_NAME_PATTERNS: RegExp[] = [
  /(?:assistente|pet|companheiro|personagem|mascote|dot|agente|ia)\s+(?:se\s+chama|[eé])\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,28})/i,
  /nome\s+do\s+(?:assistente|pet|personagem|mascote)\s*(?:[eé]|[:=-])\s*([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,28})/i,
  /seu\s+nome\s+[eé]\s+([A-Za-zÀ-ÖØ-öø-ÿ0-9_-]{2,28})/i
];

/**
 * Extrai PetIdentity (userName e petName) a partir das memórias salvas no Null Dot.
 * Ex.: "O usuário se chama Marcos e o assistente se chama Eman." -> { userName: "Marcos", petName: "Eman" }.
 * Fallback seguro: { userName: "vnzinxz", petName: "Null Dot" }.
 */
export function extractPetIdentityFromMemories(memories: Pick<MemoryRecord, "content">[]): PetIdentity {
  let userName: string | undefined;
  let petName: string | undefined;

  for (const mem of memories) {
    const text = mem.content ?? "";
    if (!text) continue;

    if (!userName) {
      for (const re of USER_NAME_PATTERNS) {
        const match = text.match(re);
        const candidate = cleanExtractedName(match?.[1]);
        if (candidate) {
          userName = candidate;
          break;
        }
      }
    }

    if (!petName) {
      for (const re of PET_NAME_PATTERNS) {
        const match = text.match(re);
        const candidate = cleanExtractedName(match?.[1]);
        if (candidate) {
          petName = candidate;
          break;
        }
      }
    }

    if (userName && petName) break;
  }

  return {
    userName: userName ?? DEFAULT_IDENTITY.userName,
    petName: petName ?? DEFAULT_IDENTITY.petName
  };
}

/**
 * Lê as memórias do Null Dot (ordenadas por importância/data) e devolve PetIdentity.
 */
export function getPetIdentity(memories?: Pick<MemoryRecord, "content">[]): PetIdentity {
  if (memories) {
    return extractPetIdentityFromMemories(memories);
  }
  try {
    const records = listMemories(80);
    return extractPetIdentityFromMemories(records);
  } catch {
    return { ...DEFAULT_IDENTITY };
  }
}
