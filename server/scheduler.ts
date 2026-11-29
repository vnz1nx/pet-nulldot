import cron, { type ScheduledTask } from "node-cron";
import { createThread, listSchedules, recordScheduleRun } from "./db.js";
import { eventBus } from "./events.js";
import { runAgentTurn } from "./agent/loop.js";

const activeJobs = new Map<string, ScheduledTask>();

export function reloadSchedules(): void {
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
