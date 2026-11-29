import { DatabaseSync } from "node:sqlite";
import { formatPtBrDateLabel, TASKHUB_DB_PATH } from "../pet/taskhubBridge.js";

type Period = "all" | "today" | "dueToday" | "tomorrow" | "todayAndTomorrow" | "overdue" | "upcoming";

interface TaskHubRequest {
  period: Period;
  countOnly: boolean;
  openApp: boolean;
}

interface PendingTask {
  title: string;
  due_date: string | null;
  due_time: string | null;
}

const PERIOD_LABELS: Record<Period, string> = {
  all: "pendentes",
  today: "na aba Hoje",
  dueToday: "com prazo para hoje",
  tomorrow: "com prazo para amanhã",
  todayAndTomorrow: "com prazo para hoje ou amanhã",
  overdue: "atrasadas",
  upcoming: "com prazos futuros"
};

export function matchTaskHubRequest(text: string): TaskHubRequest | undefined {
  const normalized = text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
  const request = normalized
    .replace(/^(?:(?:olha|legal|beleza|ok|ola|oi|por favor|(?:voce )?pode|consegue)[\s,:!.]+)+/, "")
    .replace(/\b(?:task|tak|tas)[\s-]*hub\b/g, "taskhub")
    .replace(/\bnao concluidas?\b/g, "pendentes");
  const opening = /^(ja abri|abri|abra|abre|abrir|inicie|iniciar)\s+(?:(?:o|a)\s+)?(?:(?:programa|aplicativo|app)\s+)?taskhub[\s,;.!]+(?:e\s+)?(?:(?:depois|em seguida)[\s,]+)?/.exec(request);
  const query = opening ? request.slice(opening[0].length) : request;
  const readRequest = /^(?:me\s+)?(?:ve|veja|ver|verifique|confira|consulte|liste|lista|mostra|mostre|fala|fale|diga|conta|conte|informe|quais|quantas|o que (?:ha|tem|tenho))\b/;

  if (!/\btaskhub\b/.test(request) || !readRequest.test(query)) return;
  const pendingTerms = /\b(?:pendencias?|pendentes?|(?:a|pra|para) fazer)\b/;
  const overdueTerms = /\b(?:atrasad[ao]s?|vencid[ao]s?|em atraso)\b/;
  if (!/\btarefas?\b/.test(query) && !pendingTerms.test(query) && !overdueTerms.test(query)
    && !/^o que (?:ha|tem|tenho)\b/.test(query)) return;
  if (/\b(?:concluidas?|finalizadas?|canceladas?|arquivadas?|crie|adicione|apague|exclua|remova|marque|reagende)\b/.test(query)) return;

  const today = /\bhoje\b/.test(query);
  const tomorrow = /\bamanha\b/.test(query);
  const dueToday = /\b(?:vence|vencem|venceram|prazos?)\s+(?:(?:para|pra|de)\s+)?hoje\b/.test(query);
  const overdue = overdueTerms.test(query);
  const separatePendingRequest = overdue && query.split(/[\s,;]+e\s+/).some(part => !overdueTerms.test(part) && pendingTerms.test(part));
  let period: Period = "all";
  if (overdue && !separatePendingRequest) period = "overdue";
  else if (today && tomorrow) period = "todayAndTomorrow";
  else if (today) period = dueToday ? "dueToday" : "today";
  else if (tomorrow) period = "tomorrow";
  else if (/\b(?:proximas|futuras)\b/.test(query)) period = "upcoming";

  return { period, countOnly: /\bquantas\b/.test(query), openApp: Boolean(opening && opening[1] !== "ja abri") };
}

function dateKey(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function isOverdue(task: PendingTask, today: string, now: Date): boolean {
  const { due_date: date, due_time: time } = task;
  if (!date) return false;
  if (date !== today) return date < today;
  if (!time) return false;

  const [hour, minute] = time.split(":").map(Number);
  const deadline = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute);
  return deadline.getTime() < now.getTime();
}

function describeTask(task: PendingTask, now: Date): string {
  const due = [task.due_date && formatPtBrDateLabel(task.due_date, now), task.due_time]
    .filter(Boolean)
    .join(" às ");
  const title = task.title.replace(/\s+/g, " ").trim();
  return due ? `• ${title} (${due})` : `• ${title}`;
}

export function readTaskHubRequest(
  request: TaskHubRequest,
  now = new Date(),
  dbPath = TASKHUB_DB_PATH
): { reply: string; preview: string } {
  let db: DatabaseSync | undefined;
  let tasks: PendingTask[];
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    tasks = db.prepare(`
      SELECT title, NULLIF(TRIM(due_date), '') AS due_date, NULLIF(TRIM(due_time), '') AS due_time
      FROM tasks
      WHERE COALESCE(completed, 0) = 0 AND TRIM(title) <> ''
      ORDER BY due_date IS NULL, due_date, due_time IS NULL, due_time, title
    `).all() as unknown as PendingTask[];
  } catch {
    return {
      reply: "Não consegui consultar o banco local do TaskHub neste perfil.",
      preview: "Banco local do TaskHub indisponível."
    };
  } finally {
    db?.close();
  }

  const today = dateKey(now);
  const tomorrow = dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
  const overdue = tasks.filter(task => isOverdue(task, today, now));
  const overdueToday = overdue.filter(task => task.due_date === today);
  const stillDueToday = tasks.filter(task => task.due_date === today && !isOverdue(task, today, now));
  const upcoming = tasks.filter(task => task.due_date && task.due_date > today);
  const undated = tasks.filter(task => !task.due_date);
  const groups = {
    today: { label: "Ainda para hoje", tasks: stillDueToday },
    overdueToday: { label: "Atrasadas de hoje", tasks: overdueToday },
    tomorrow: { label: "Para amanhã", tasks: upcoming.filter(task => task.due_date === tomorrow) },
    overdue: { label: "Atrasadas", tasks: overdue },
    upcoming: { label: "Próximas", tasks: upcoming },
    undated: { label: "Sem prazo", tasks: undated }
  };
  const groupsByPeriod = {
    all: [groups.overdue, groups.today, groups.upcoming, groups.undated],
    today: [groups.overdue, groups.today],
    dueToday: [groups.overdueToday, groups.today],
    todayAndTomorrow: [groups.overdueToday, groups.today, groups.tomorrow],
    tomorrow: [groups.tomorrow],
    upcoming: [groups.upcoming],
    overdue: [groups.overdue]
  };
  const selected = groupsByPeriod[request.period];
  const count = selected.reduce((total, group) => total + group.tasks.length, 0);
  const label = PERIOD_LABELS[request.period];
  const headline = count === 1
    ? `TaskHub · 1 tarefa ${label === "pendentes" || label === "atrasadas" ? label.slice(0, -1) : label}`
    : `TaskHub · ${count} tarefas ${label}`;
  const sections = request.countOnly ? [] : selected.filter(group => group.tasks.length > 0).map(group => [
    `${group.label} (${group.tasks.length})`,
    ...group.tasks.map(task => describeTask(task, now))
  ].join("\n"));

  const todayCount = overdue.length + stillDueToday.length;
  const todaySummary = request.period === "all" && !request.countOnly
    ? [`A aba Hoje do TaskHub reúne ${todayCount} ${todayCount === 1 ? "tarefa pendente" : "tarefas pendentes"}.`]
    : [];

  return { reply: [headline, ...todaySummary, ...sections].join("\n\n"), preview: headline };
}
