import { execFile } from "node:child_process";
import cron, { type ScheduledTask } from "node-cron";
import {
  createThread,
  listDueReminders,
  listSchedules,
  markReminderFired,
  recordScheduleRun,
  type ReminderRecord
} from "./db.js";
import { eventBus } from "./events.js";
import { runAgentTurn } from "./agent/loop.js";

const activeJobs = new Map<string, ScheduledTask>();
let reminderInterval: NodeJS.Timeout | null = null;

function sendDesktopAlert(title: string, body: string): void {
  try {
    execFile("notify-send", ["-u", "critical", "-a", "Null Dot", title, body], () => {
      // ignora falha se daemon de notificação não estiver disponível
    });
  } catch {
    // ignora
  }
  try {
    execFile("canberra-gtk-play", ["-i", "complete"], (err) => {
      if (err) {
        execFile("canberra-gtk-play", ["-i", "bell"], () => {});
      }
    });
  } catch {
    // ignora
  }
}

export function formatReminderDateTime(ms: number): string {
  return new Date(ms).toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function fireReminder(rem: ReminderRecord): void {
  markReminderFired(rem.id);
  const when = formatReminderDateTime(rem.due_at);
  const body = rem.notes ? `${rem.title}\n${rem.notes}\n(${when})` : `${rem.title} (${when})`;

  sendDesktopAlert("⏰ Lembrete · Null Dot", body);

  const bubbleText = `⏰ ${rem.title}`.slice(0, 72);
  eventBus.setPetState("waving", bubbleText);
  eventBus.broadcast({
    type: "reminder:fired",
    payload: {
      id: rem.id,
      title: rem.title,
      notes: rem.notes,
      due_at: rem.due_at,
      when
    }
  });

  setTimeout(() => {
    const cur = eventBus.getPetState();
    if (cur.state === "waving" && cur.bubble === bubbleText) {
      eventBus.setPetState("idle");
    }
  }, 15_000);
}

/**
 * Verifica lembretes pontuais vencidos (0 MB VRAM, nunca acorda o Bonsai).
 */
export function checkDueReminders(): number {
  const due = listDueReminders(Date.now());
  for (const rem of due) {
    fireReminder(rem);
  }
  return due.length;
}

export function startReminderLoop(): void {
  if (reminderInterval) return;
  // Checa imediatamente no boot (pega lembretes que venceram com o PC desligado)
  checkDueReminders();
  reminderInterval = setInterval(() => {
    try {
      checkDueReminders();
    } catch {
      // mantém loop vivo
    }
  }, 15_000);
  reminderInterval.unref?.();
}

export function reloadSchedules(): void {
  startReminderLoop();

  for (const job of activeJobs.values()) {
    job.stop();
  }
  activeJobs.clear();

  for (const sch of listSchedules()) {
    if (!sch.enabled) continue;
    if (!cron.validate(sch.cron_expr)) continue;

    const job = cron.schedule(sch.cron_expr, async () => {
      try {
        const thread = createThread(`[Cron] ${sch.name}`);
        const out = await runAgentTurn({
          threadId: thread.id,
          userText: sch.prompt,
          onScheduleChanged: reloadSchedules
        });
        recordScheduleRun(sch.id, out.reply);
        sendDesktopAlert(`Null Dot · ${sch.name}`, out.reply.slice(0, 180));
        eventBus.broadcast({
          type: "schedule:ran",
          payload: { id: sch.id, name: sch.name, preview: out.reply.slice(0, 200) }
        });
      } catch (err) {
        recordScheduleRun(sch.id, `Erro: ${err instanceof Error ? err.message : String(err)}`);
      }
    });
    activeJobs.set(sch.id, job);
  }
}
