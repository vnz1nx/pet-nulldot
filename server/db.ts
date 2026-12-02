import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";

export const DATA_DIR = path.join(os.homedir(), ".null-dot");
export const SKILLS_DIR = path.join(DATA_DIR, "skills");
export const CUSTOM_ASSETS_DIR = path.join(DATA_DIR, "custom-assets");
export const DB_PATH = path.join(DATA_DIR, "null-dot.db");
export const SECRETS_PATH = path.join(DATA_DIR, "secrets.json");
export const GUIDELINES_PATH = path.join(DATA_DIR, "diretrizes.md");

export interface ProviderSecrets {
  openaiApiKey?: string;
  geminiApiKey?: string;
  anthropicApiKey?: string;
  openrouterApiKey?: string;
  remoteToken?: string;
}

export type PetActivity = "walk" | "pc" | "devotional" | "prayer" | "bed" | "study";

export interface ModelConfig {
  mode: "manual" | "auto" | "council" | "pipeline";
  activeProvider: ProviderId;
  activeModel: string;
  councilMembers: Array<{ provider: ProviderId; model: string }>;
  councilSynthesizer: { provider: ProviderId; model: string };
  pipelineStages: {
    planner: { provider: ProviderId; model: string };
    executor: { provider: ProviderId; model: string };
    reviewer: { provider: ProviderId; model: string };
  };
  ollamaBaseUrl: string;
  openrouterDefaultModel: string;
  openaiDefaultModel: string;
  geminiDefaultModel: string;
  anthropicDefaultModel: string;
  ollamaDefaultModel: string;
  bonsaiIdleSec: number;
  bonsaiThinking: "auto" | "on" | "off";
  sandboxShell: boolean;
  requireApprovalDestructive: boolean;
  remoteEnabled: boolean;
  petWalking: boolean;
  petSkin: "vnz-auto" | "vnz-digital" | "vnz-casual" | "null-signal";
  petActivity: PetActivity;
  petRoutineEnabled: boolean;
  petClimbEnabled: boolean;
  petTaskReminders: boolean;
}

export type ProviderId =
  | "bonsai-local"
  | "codex-cli"
  | "openai"
  | "gemini"
  | "anthropic"
  | "openrouter"
  | "ollama";

export const DEFAULT_CONFIG: ModelConfig = {
  mode: "manual",
  activeProvider: "bonsai-local",
  activeModel: "ternary-bonsai-2-9b",
  councilMembers: [
    { provider: "bonsai-local", model: "ternary-bonsai-2-9b" },
    { provider: "codex-cli", model: "codex-default" },
    { provider: "gemini", model: "gemini-2.5-flash" }
  ],
  councilSynthesizer: { provider: "codex-cli", model: "codex-default" },
  pipelineStages: {
    planner: { provider: "gemini", model: "gemini-2.5-pro" },
    executor: { provider: "codex-cli", model: "codex-default" },
    reviewer: { provider: "anthropic", model: "claude-sonnet-4-5" }
  },
  ollamaBaseUrl: "http://127.0.0.1:11434",
  openaiDefaultModel: "gpt-4.1",
  geminiDefaultModel: "gemini-2.5-flash",
  anthropicDefaultModel: "claude-sonnet-4-5",
  openrouterDefaultModel: "deepseek/deepseek-r1",
  ollamaDefaultModel: "qwen2.5:3b",
  bonsaiIdleSec: 180,
  bonsaiThinking: "auto",
  sandboxShell: true,
  requireApprovalDestructive: true,
  remoteEnabled: true,
  petWalking: true,
  petSkin: "vnz-auto",
  petActivity: "walk",
  petRoutineEnabled: true,
  petClimbEnabled: true,
  petTaskReminders: true
};

export interface ThreadRecord {
  id: string;
  title: string;
  created_at: number;
  updated_at: number;
}

export interface MessageRecord {
  id: string;
  thread_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  meta_json: string | null;
  created_at: number;
}

export interface MemoryRecord {
  id: string;
  category: string;
  content: string;
  importance: number;
  created_at: number;
}

export interface ScheduleRecord {
  id: string;
  name: string;
  cron_expr: string;
  prompt: string;
  enabled: number;
  last_run_at: number | null;
  last_result: string | null;
  created_at: number;
}

export interface ReminderRecord {
  id: string;
  title: string;
  notes: string;
  due_at: number;
  status: "pending" | "fired" | "done";
  fired_at: number | null;
  created_at: number;
}

let dbInstance: DatabaseSync | null = null;

export function ensureDataDirs(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(SKILLS_DIR, { recursive: true, mode: 0o700 });

  // Arquivo de diretrizes manuais do usuário (começa em branco para configuração livre)
  if (!fs.existsSync(GUIDELINES_PATH)) {
    fs.writeFileSync(GUIDELINES_PATH, "", { encoding: "utf-8", mode: 0o600 });
  }

  // Cria uma skill inicial de exemplo se a pasta estiver vazia
  const starterSkill = path.join(SKILLS_DIR, "rotina-sistema.md");
  if (!fs.existsSync(starterSkill)) {
    fs.writeFileSync(
      starterSkill,
      `# Skill: Diagnóstico Rápido do Sistema\n\nQuando o usuário pedir status do notebook, verifique disco (\`df -h /\`), memória (\`free -h\`), GPU (\`nvidia-smi\`) e processos pesados em uma única checagem objetiva.\n`,
      "utf-8"
    );
  }
}

export function readGuidelines(): string {
  ensureDataDirs();
  try {
    return fs.readFileSync(GUIDELINES_PATH, "utf-8");
  } catch {
    return "";
  }
}

export function saveGuidelines(content: string): string {
  ensureDataDirs();
  const normalized = content.replace(/\r\n/g, "\n");
  fs.writeFileSync(GUIDELINES_PATH, normalized, { encoding: "utf-8", mode: 0o600 });
  return normalized;
}

export function getDb(): DatabaseSync {
  if (dbInstance) return dbInstance;
  ensureDataDirs();
  const db = new DatabaseSync(DB_PATH);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS threads (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      thread_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      meta_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      content TEXT NOT NULL,
      importance INTEGER NOT NULL DEFAULT 3,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS schedules (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      cron_expr TEXT NOT NULL,
      prompt TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_run_at INTEGER,
      last_result TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '',
      due_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      fired_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(status, due_at);
  `);
  dbInstance = db;
  return db;
}

export function loadSecrets(): ProviderSecrets {
  ensureDataDirs();
  let secrets: ProviderSecrets = {};
  if (fs.existsSync(SECRETS_PATH)) {
    try {
      secrets = JSON.parse(fs.readFileSync(SECRETS_PATH, "utf-8"));
    } catch {
      secrets = {};
    }
  }
  if (!secrets.remoteToken) {
    secrets.remoteToken = crypto.randomBytes(18).toString("hex");
    saveSecrets(secrets);
  }
  return secrets;
}

export function saveSecrets(partial: Partial<ProviderSecrets>): ProviderSecrets {
  ensureDataDirs();
  const current = fs.existsSync(SECRETS_PATH)
    ? (JSON.parse(fs.readFileSync(SECRETS_PATH, "utf-8")) as ProviderSecrets)
    : {};
  const next: ProviderSecrets = { ...current };
  for (const [k, v] of Object.entries(partial)) {
    if (v !== undefined) {
      (next as Record<string, string>)[k] = v.trim();
    }
  }
  if (!next.remoteToken) {
    next.remoteToken = crypto.randomBytes(18).toString("hex");
  }
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(next, null, 2), { mode: 0o600 });
  try {
    fs.chmodSync(SECRETS_PATH, 0o600);
  } catch {
    // ignora em FS sem chmod
  }
  return next;
}

export function getConfig(): ModelConfig {
  const db = getDb();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'config'").get() as { value: string } | undefined;
  if (!row) return { ...DEFAULT_CONFIG };
  try {
    return { ...DEFAULT_CONFIG, ...JSON.parse(row.value) };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

export function saveConfig(partial: Partial<ModelConfig>): ModelConfig {
  const db = getDb();
  const merged = { ...getConfig(), ...partial };
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('config', ?)").run(JSON.stringify(merged));
  return merged;
}

export function listThreads(): ThreadRecord[] {
  return getDb().prepare("SELECT * FROM threads ORDER BY updated_at DESC LIMIT 60").all() as unknown as ThreadRecord[];
}

export function createThread(title = "Nova conversa"): ThreadRecord {
  const now = Date.now();
  const id = `thr_${crypto.randomUUID().slice(0, 12)}`;
  getDb()
    .prepare("INSERT INTO threads (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)")
    .run(id, title, now, now);
  return { id, title, created_at: now, updated_at: now };
}

export function deleteThread(id: string): void {
  const db = getDb();
  db.prepare("DELETE FROM messages WHERE thread_id = ?").run(id);
  db.prepare("DELETE FROM threads WHERE id = ?").run(id);
}

export function updateThreadTitle(id: string, title: string): void {
  getDb().prepare("UPDATE threads SET title = ?, updated_at = ? WHERE id = ?").run(title.slice(0, 80), Date.now(), id);
}

export function listMessages(threadId: string): MessageRecord[] {
  return getDb()
    .prepare("SELECT * FROM messages WHERE thread_id = ? ORDER BY created_at ASC")
    .all(threadId) as unknown as MessageRecord[];
}

export function addMessage(
  threadId: string,
  role: "user" | "assistant" | "system",
  content: string,
  meta?: Record<string, unknown>
): MessageRecord {
  const now = Date.now();
  const id = `msg_${crypto.randomUUID().slice(0, 12)}`;
  const metaJson = meta ? JSON.stringify(meta) : null;
  const db = getDb();
  db.prepare(
    "INSERT INTO messages (id, thread_id, role, content, meta_json, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(id, threadId, role, content, metaJson, now);
  db.prepare("UPDATE threads SET updated_at = ? WHERE id = ?").run(now, threadId);
  return { id, thread_id: threadId, role, content, meta_json: metaJson, created_at: now };
}

export function listMemories(limit = 80): MemoryRecord[] {
  return getDb()
    .prepare("SELECT * FROM memories ORDER BY importance DESC, created_at DESC LIMIT ?")
    .all(limit) as unknown as MemoryRecord[];
}

export function addMemory(content: string, category = "geral", importance = 3): MemoryRecord {
  const cleaned = content.trim();
  const safeCategory = (category || "geral").trim() || "geral";
  const clampedImp = Math.max(1, Math.min(5, Number.isFinite(importance) ? Math.round(importance) : 3));
  const now = Date.now();
  const db = getDb();

  // Deduplica registros idênticos (case-insensitive) atualizando categoria/importância/timestamp
  const existing = db
    .prepare("SELECT * FROM memories WHERE lower(trim(content)) = lower(?) LIMIT 1")
    .get(cleaned) as MemoryRecord | undefined;

  if (existing) {
    db.prepare("UPDATE memories SET category = ?, content = ?, importance = ?, created_at = ? WHERE id = ?").run(
      safeCategory,
      cleaned,
      clampedImp,
      now,
      existing.id
    );
    return { id: existing.id, category: safeCategory, content: cleaned, importance: clampedImp, created_at: now };
  }

  const id = `mem_${crypto.randomUUID().slice(0, 12)}`;
  db.prepare("INSERT INTO memories (id, category, content, importance, created_at) VALUES (?, ?, ?, ?, ?)").run(
    id,
    safeCategory,
    cleaned,
    clampedImp,
    now
  );
  return { id, category: safeCategory, content: cleaned, importance: clampedImp, created_at: now };
}

export function deleteMemory(id: string): void {
  getDb().prepare("DELETE FROM memories WHERE id = ?").run(id);
}

export function deleteMemoryByQuery(idOrQuery: string): MemoryRecord[] {
  const q = idOrQuery.trim();
  if (!q) return [];
  const db = getDb();

  const byId = db.prepare("SELECT * FROM memories WHERE id = ?").get(q) as MemoryRecord | undefined;
  if (byId) {
    db.prepare("DELETE FROM memories WHERE id = ?").run(byId.id);
    return [byId];
  }

  const all = listMemories(200);
  const needle = q.toLowerCase();
  const matched = all.filter((m) => m.content.toLowerCase().includes(needle) || m.category.toLowerCase() === needle);
  for (const m of matched) {
    db.prepare("DELETE FROM memories WHERE id = ?").run(m.id);
  }
  return matched;
}

export function listSchedules(): ScheduleRecord[] {
  return getDb().prepare("SELECT * FROM schedules ORDER BY created_at DESC").all() as unknown as ScheduleRecord[];
}

export function createSchedule(name: string, cronExpr: string, prompt: string): ScheduleRecord {
  const now = Date.now();
  const id = `sch_${crypto.randomUUID().slice(0, 10)}`;
  getDb()
    .prepare(
      "INSERT INTO schedules (id, name, cron_expr, prompt, enabled, last_run_at, last_result, created_at) VALUES (?, ?, ?, ?, 1, NULL, NULL, ?)"
    )
    .run(id, name, cronExpr, prompt, now);
  return { id, name, cron_expr: cronExpr, prompt, enabled: 1, last_run_at: null, last_result: null, created_at: now };
}

export function toggleSchedule(id: string, enabled: boolean): void {
  getDb().prepare("UPDATE schedules SET enabled = ? WHERE id = ?").run(enabled ? 1 : 0, id);
}

export function recordScheduleRun(id: string, result: string): void {
  getDb()
    .prepare("UPDATE schedules SET last_run_at = ?, last_result = ? WHERE id = ?")
    .run(Date.now(), result.slice(0, 2000), id);
}

export function deleteSchedule(id: string): void {
  getDb().prepare("DELETE FROM schedules WHERE id = ?").run(id);
}

export function listReminders(includeDone = false): ReminderRecord[] {
  const sql = includeDone
    ? "SELECT * FROM reminders ORDER BY due_at ASC LIMIT 100"
    : "SELECT * FROM reminders WHERE status != 'done' ORDER BY due_at ASC LIMIT 100";
  return getDb().prepare(sql).all() as unknown as ReminderRecord[];
}

export function listDueReminders(now = Date.now()): ReminderRecord[] {
  return getDb()
    .prepare("SELECT * FROM reminders WHERE status = 'pending' AND due_at <= ? ORDER BY due_at ASC")
    .all(now) as unknown as ReminderRecord[];
}

export function createReminder(title: string, dueAtMs: number, notes = ""): ReminderRecord {
  const now = Date.now();
  const id = `rem_${crypto.randomUUID().slice(0, 10)}`;
  const cleanTitle = title.trim() || "Lembrete";
  const cleanNotes = notes.trim();
  getDb()
    .prepare(
      "INSERT INTO reminders (id, title, notes, due_at, status, fired_at, created_at) VALUES (?, ?, ?, ?, 'pending', NULL, ?)"
    )
    .run(id, cleanTitle, cleanNotes, Math.round(dueAtMs), now);
  return {
    id,
    title: cleanTitle,
    notes: cleanNotes,
    due_at: Math.round(dueAtMs),
    status: "pending",
    fired_at: null,
    created_at: now
  };
}

export function markReminderFired(id: string): void {
  getDb().prepare("UPDATE reminders SET status = 'fired', fired_at = ? WHERE id = ?").run(Date.now(), id);
}

export function completeReminder(id: string): void {
  getDb().prepare("UPDATE reminders SET status = 'done' WHERE id = ?").run(id);
}

export function deleteReminderByQuery(idOrQuery: string): ReminderRecord[] {
  const q = idOrQuery.trim();
  if (!q) return [];
  const db = getDb();
  const byId = db.prepare("SELECT * FROM reminders WHERE id = ?").get(q) as ReminderRecord | undefined;
  if (byId) {
    db.prepare("DELETE FROM reminders WHERE id = ?").run(byId.id);
    return [byId];
  }
  const all = listReminders(true);
  const needle = q.toLowerCase();
  const matched = all.filter((r) => r.title.toLowerCase().includes(needle) || r.notes.toLowerCase().includes(needle));
  for (const r of matched) {
    db.prepare("DELETE FROM reminders WHERE id = ?").run(r.id);
  }
  return matched;
}
