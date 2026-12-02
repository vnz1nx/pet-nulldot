import { useCallback, useEffect, useRef, useState } from "react";
import { apiFetch, connectWs, type StudyTimerState } from "../api";
import { formatStudyClock, formatStudySummary, type PetActivity } from "../pet/miniVnzData";

type ProviderId =
  | "bonsai-local"
  | "codex-cli"
  | "openai"
  | "gemini"
  | "anthropic"
  | "openrouter"
  | "ollama";
type RouterMode = "manual" | "auto" | "council" | "pipeline";
type TabId = "chat" | "models" | "autonomy" | "remote";

interface ProviderStatus {
  id: ProviderId;
  label: string;
  available: boolean;
  reason: string;
  models: string[];
}

interface BonsaiRuntimeStatus {
  installed: boolean;
  visionAvailable: boolean;
  state: "sleeping" | "starting" | "awake";
  visionLoaded: boolean;
  pid: number | null;
  port: number;
  idleTimeoutSec: number;
  idleExpiresAt: number | null;
  lastTokPerSec: number | null;
  lastBootMs: number | null;
}

interface ModelConfig {
  mode: RouterMode;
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
  openaiDefaultModel: string;
  geminiDefaultModel: string;
  anthropicDefaultModel: string;
  openrouterDefaultModel: string;
  ollamaDefaultModel: string;
  bonsaiIdleSec: number;
  bonsaiThinking: "auto" | "on" | "off";
  sandboxShell: boolean;
  requireApprovalDestructive: boolean;
  remoteEnabled: boolean;
  petWalking: boolean;
  petSkin: "vnz-auto" | "vnz-digital" | "vnz-casual" | "null-signal";
  petActivity?: PetActivity;
  petRoutineEnabled: boolean;
  petClimbEnabled: boolean;
  petTaskReminders: boolean;
}

interface HealthData {
  ok: boolean;
  pet: { state: string; bubble?: string };
  petIdentity?: { userName: string; petName: string };
  studyTimer?: StudyTimerState;
  bonsai?: BonsaiRuntimeStatus;
  providers: ProviderStatus[];
  capabilities: Record<string, { ok: boolean; detail: string }>;
  config: ModelConfig;
  remote: { tailscaleIp: string | null; port: number; url: string | null; token: string };
  secretsConfigured: { openai: boolean; gemini: boolean; anthropic: boolean; openrouter: boolean };
  approvals: PendingApproval[];
}

interface PendingApproval {
  id: string;
  action: string;
  detail: string;
  createdAt: number;
}

interface ThreadRecord {
  id: string;
  title: string;
  updated_at: number;
}

interface MessageRecord {
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  meta_json: string | null;
  created_at: number;
}

interface MemoryRecord {
  id: string;
  category: string;
  content: string;
  importance: number;
}

interface SkillItem {
  name: string;
  content: string;
}

interface ScheduleRecord {
  id: string;
  name: string;
  cron_expr: string;
  prompt: string;
  enabled: number;
  last_run_at: number | null;
  last_result: string | null;
}

interface LiveStreamState {
  threadId: string;
  phase: "start" | "streaming" | "tool" | "done";
  content: string;
  reasoning: string;
  status?: string;
}

const MODE_LABELS: Record<RouterMode, { label: string; desc: string }> = {
  auto: { label: "Auto-Roteador", desc: "Escolhe o melhor modelo por tarefa" },
  manual: { label: "Manual", desc: "Usa 1 modelo fixo escolhido por você" },
  council: { label: "União: Comitê", desc: "Consulta vários modelos em paralelo e sintetiza" },
  pipeline: { label: "União: Pipeline", desc: "Planejador → Executor → Revisor com modelos diferentes" }
};

export function App() {
  const [tab, setTab] = useState<TabId>("chat");
  const [health, setHealth] = useState<HealthData | null>(null);
  const [threads, setThreads] = useState<ThreadRecord[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [messages, setMessages] = useState<MessageRecord[]>([]);
  const [input, setInput] = useState("");
  const [attachedImage, setAttachedImage] = useState<{
    base64: string;
    mimeType: string;
    previewUrl: string;
    name: string;
  } | null>(null);
  const [sending, setSending] = useState(false);
  const [liveStream, setLiveStream] = useState<LiveStreamState | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [memories, setMemories] = useState<MemoryRecord[]>([]);
  const [guidelines, setGuidelines] = useState("");
  const [guidelinesPath, setGuidelinesPath] = useState("~/.null-dot/diretrizes.md");
  const [guidelinesDirty, setGuidelinesDirty] = useState(false);
  const [savingGuidelines, setSavingGuidelines] = useState(false);
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [schedules, setSchedules] = useState<ScheduleRecord[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [shotPreview, setShotPreview] = useState<string | null>(null);
  const [studyClockNow, setStudyClockNow] = useState<number>(() => Date.now());

  // Formulários
  const [secretForm, setSecretForm] = useState({
    openaiApiKey: "",
    geminiApiKey: "",
    anthropicApiKey: "",
    openrouterApiKey: ""
  });
  const [newMem, setNewMem] = useState({ content: "", category: "preferencia" });
  const [newSkill, setNewSkill] = useState({ name: "", content: "" });
  const [newSchedule, setNewSchedule] = useState({ name: "", cron_expr: "0 8 * * *", prompt: "" });

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const guidelinesDirtyRef = useRef(false);
  guidelinesDirtyRef.current = guidelinesDirty;

  const processImageFile = async (file: File) => {
    if (!file.type.startsWith("image/")) {
      notify("Selecione ou cole um arquivo de imagem (PNG, JPG, WebP).");
      return;
    }
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Falha ao ler imagem."));
        reader.readAsDataURL(file);
      });

      // Redimensiona imagens muito grandes para até 1280px mantendo nitidez de texto e protegendo a VRAM da RTX 2050
      const optimized = await new Promise<{ base64: string; mimeType: string; previewUrl: string }>((resolve) => {
        const img = new Image();
        img.onload = () => {
          const maxSide = 1280;
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * scale));
          const h = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            const comma = dataUrl.indexOf(",");
            resolve({
              base64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
              mimeType: file.type || "image/png",
              previewUrl: dataUrl
            });
            return;
          }
          ctx.drawImage(img, 0, 0, w, h);
          const outMime = file.type === "image/png" && w * h <= 900_000 ? "image/png" : "image/jpeg";
          const outUrl = canvas.toDataURL(outMime, 0.9);
          const comma = outUrl.indexOf(",");
          resolve({
            base64: comma >= 0 ? outUrl.slice(comma + 1) : outUrl,
            mimeType: outMime,
            previewUrl: outUrl
          });
        };
        img.onerror = () => {
          const comma = dataUrl.indexOf(",");
          resolve({
            base64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
            mimeType: file.type || "image/png",
            previewUrl: dataUrl
          });
        };
        img.src = dataUrl;
      });

      setAttachedImage({ ...optimized, name: file.name || "print.png" });
    } catch (err) {
      notify(err instanceof Error ? err.message : "Erro ao processar imagem.");
    }
  };

  const handleChatPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const items = Array.from(e.clipboardData?.items ?? []);
    const imgItem = items.find((it) => it.type.startsWith("image/"));
    if (imgItem) {
      const file = imgItem.getAsFile();
      if (file) {
        e.preventDefault();
        void processImageFile(file);
      }
    }
  };

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  };

  const refreshHealth = useCallback(async () => {
    try {
      const data = await apiFetch<HealthData>("/api/health");
      setHealth(data);
      setApprovals(data.approvals ?? []);
    } catch (err) {
      notify(`Erro ao conectar ao daemon: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  const refreshThreads = useCallback(async () => {
    const res = await apiFetch<{ threads: ThreadRecord[] }>("/api/threads");
    setThreads(res.threads);
    setActiveThreadId((cur) => cur ?? res.threads[0]?.id ?? null);
  }, []);

  const refreshMessages = useCallback(async (tid: string) => {
    const res = await apiFetch<{ messages: MessageRecord[] }>(`/api/threads/${tid}/messages`);
    setMessages(res.messages);
  }, []);

  const refreshAutonomy = useCallback(async () => {
    const [m, sk, sch, gd] = await Promise.all([
      apiFetch<{ memories: MemoryRecord[] }>("/api/memories"),
      apiFetch<{ skills: SkillItem[] }>("/api/skills"),
      apiFetch<{ schedules: ScheduleRecord[] }>("/api/schedules"),
      apiFetch<{ content: string; path: string }>("/api/guidelines")
    ]);
    setMemories(m.memories);
    setSkills(sk.skills);
    setSchedules(sch.schedules);
    setGuidelinesPath(gd.path);
    if (!guidelinesDirtyRef.current) {
      setGuidelines(gd.content);
    }
  }, []);

  useEffect(() => {
    document.body.classList.add("panel-mode");
    return () => document.body.classList.remove("panel-mode");
  }, []);

  useEffect(() => {
    void refreshHealth();
    void refreshThreads();
    void refreshAutonomy();

    const unsub = connectWs((evt) => {
      if (evt.type === "approval:requested") {
        setApprovals((prev) => [...prev, evt.payload as PendingApproval]);
      } else if (evt.type === "approval:resolved") {
        const p = evt.payload as { id: string };
        setApprovals((prev) => prev.filter((a) => a.id !== p.id));
      } else if (evt.type === "thread:updated") {
        void refreshThreads();
        const p = evt.payload as { threadId: string };
        setActiveThreadId((cur) => {
          if (cur === p.threadId) void refreshMessages(p.threadId);
          return cur;
        });
      } else if (evt.type === "memories:updated") {
        const p = evt.payload as { memories?: MemoryRecord[] };
        if (Array.isArray(p.memories)) {
          setMemories(p.memories);
        } else {
          void refreshAutonomy();
        }
      } else if (evt.type === "guidelines:updated") {
        const p = evt.payload as { content?: string; path?: string };
        if (p.path) setGuidelinesPath(p.path);
        if (typeof p.content === "string" && !guidelinesDirtyRef.current) {
          setGuidelines(p.content);
        }
      } else if (evt.type === "chat:stream") {
        const p = evt.payload as Partial<LiveStreamState> & { threadId?: string };
        if (!p.threadId) return;
        if (p.phase === "done") {
          setLiveStream((cur) => (cur?.threadId === p.threadId ? null : cur));
        } else {
          setLiveStream((cur) => ({
            threadId: p.threadId!,
            phase: p.phase ?? cur?.phase ?? "streaming",
            content: p.content !== undefined ? p.content : cur && cur.threadId === p.threadId ? cur.content : "",
            reasoning: p.reasoning !== undefined ? p.reasoning : cur && cur.threadId === p.threadId ? cur.reasoning : "",
            status: p.status ?? (p.phase === "streaming" ? undefined : cur?.status)
          }));
        }
      } else if (evt.type === "pet:state") {
        setHealth((prev) => (prev ? { ...prev, pet: evt.payload as { state: string; bubble?: string } } : prev));
      } else if (evt.type === "pet:study") {
        const p = evt.payload as StudyTimerState;
        setHealth((prev) => (prev ? { ...prev, studyTimer: p } : prev));
      } else if (evt.type === "pet:activity") {
        const p = evt.payload as { activity?: PetActivity };
        if (p.activity) {
          setHealth((prev) =>
            prev ? { ...prev, config: { ...prev.config, petActivity: p.activity } } : prev
          );
        }
      } else if (evt.type === "pet:config") {
        const p = evt.payload as Partial<ModelConfig>;
        setHealth((prev) => (prev ? { ...prev, config: { ...prev.config, ...p } } : prev));
      } else if (evt.type === "bonsai:status") {
        const b = evt.payload as BonsaiRuntimeStatus;
        setHealth((prev) => (prev ? { ...prev, bonsai: b } : prev));
      }
    });
    return unsub;
  }, [refreshHealth, refreshThreads, refreshMessages, refreshAutonomy]);

  useEffect(() => {
    if (activeThreadId) {
      void refreshMessages(activeThreadId);
    } else {
      setMessages([]);
    }
  }, [activeThreadId, refreshMessages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: liveStream ? "auto" : "smooth" });
  }, [messages, sending, liveStream?.content, liveStream?.reasoning, liveStream?.status]);

  useEffect(() => {
    if (!health?.studyTimer?.running) return;
    const id = window.setInterval(() => setStudyClockNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [health?.studyTimer?.running]);

  const updateConfig = async (partial: Partial<ModelConfig>) => {
    const res = await apiFetch<{ config: ModelConfig }>("/api/config", {
      method: "PUT",
      body: JSON.stringify(partial)
    });
    setHealth((prev) => (prev ? { ...prev, config: res.config } : prev));
    notify("Configuração atualizada.");
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const text = input.trim();
    const img = attachedImage;
    if ((!text && !img) || sending) return;
    setSending(true);
    setInput("");
    setAttachedImage(null);
    try {
      let tid = activeThreadId;
      if (!tid) {
        const created = await apiFetch<{ thread: ThreadRecord }>("/api/threads", {
          method: "POST",
          body: JSON.stringify({ title: (text || "Análise de print").slice(0, 50) })
        });
        tid = created.thread.id;
        setActiveThreadId(tid);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `tmp_${Date.now()}`,
          role: "user",
          content: text || "Analise esta imagem e me ajude com a resposta/solução.",
          meta_json: img ? JSON.stringify({ hasImage: true, imagePreviewUrl: img.previewUrl }) : null,
          created_at: Date.now()
        }
      ]);
      await apiFetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({
          threadId: tid,
          message: text,
          ...(img ? { imageBase64: img.base64, imageMimeType: img.mimeType } : {})
        })
      });
      setLiveStream(null);
      await Promise.all([refreshMessages(tid), refreshThreads()]);
    } catch (err) {
      setLiveStream(null);
      notify(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  const handleApproval = async (id: string, approved: boolean) => {
    await apiFetch(`/api/approvals/${id}`, {
      method: "POST",
      body: JSON.stringify({ approved })
    });
    setApprovals((prev) => prev.filter((a) => a.id !== id));
    notify(approved ? "Ação aprovada." : "Ação recusada.");
  };

  const saveApiKeys = async () => {
    const payload: Record<string, string> = {};
    if (secretForm.openaiApiKey.trim()) payload.openaiApiKey = secretForm.openaiApiKey;
    if (secretForm.geminiApiKey.trim()) payload.geminiApiKey = secretForm.geminiApiKey;
    if (secretForm.anthropicApiKey.trim()) payload.anthropicApiKey = secretForm.anthropicApiKey;
    if (secretForm.openrouterApiKey.trim()) payload.openrouterApiKey = secretForm.openrouterApiKey;
    await apiFetch("/api/secrets", { method: "PUT", body: JSON.stringify(payload) });
    setSecretForm({ openaiApiKey: "", geminiApiKey: "", anthropicApiKey: "", openrouterApiKey: "" });
    await refreshHealth();
    notify("Chaves salvas com segurança em ~/.null-dot/secrets.json (chmod 600).");
  };

  const toggleCouncilMember = async (provider: ProviderId, model: string) => {
    if (!health) return;
    const list = health.config.councilMembers;
    const exists = list.some((m) => m.provider === provider);
    const next = exists ? list.filter((m) => m.provider !== provider) : [...list, { provider, model }];
    if (next.length === 0) return;
    await updateConfig({ councilMembers: next });
  };

  const cfg = health?.config;
  const activeProvidersCount = health?.providers.filter((p) => p.available).length ?? 0;

  return (
    <div className="flex h-screen w-screen flex-col bg-[#090a0d] text-zinc-100">
      {/* Header estilo monitor CRT Null Signal */}
      <header className="flex items-center justify-between border-b border-[#232735] bg-[#0e1016] px-4 py-2.5">
        <div className="flex items-center gap-3">
          <img src="./assets/icon.png" alt="Null" className="pixel-canvas h-9 w-9 rounded-lg border border-[#2b3040] bg-[#141720] p-0.5" />
          <div>
            <div className="flex items-center gap-2">
              <span className="font-crt text-sm font-bold tracking-widest text-[#ff3b30]">NULL DOT</span>
              <span className="rounded bg-[#1b1f2c] px-1.5 py-0.5 font-crt text-[10px] text-zinc-300">
                {health?.pet.state ?? "idle"}
              </span>
              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-crt text-[10px] text-emerald-400">
                {activeProvidersCount} modelo(s) prontos
              </span>
            </div>
            <p className="text-[11px] text-zinc-400">
              Agente autônomo local · Multi-Modelos + REPL + Wayland + Tailscale
            </p>
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-lg border border-[#232735] bg-[#0a0c10] p-1">
          {(
            [
              ["chat", "Chat"],
              ["models", "Modelos & União"],
              ["autonomy", "Autonomia"],
              ["remote", "Remoto & Pet"]
            ] as Array<[TabId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                tab === id
                  ? "bg-[#ff3b30] text-white shadow"
                  : "text-zinc-400 hover:bg-[#171a24] hover:text-zinc-100"
              }`}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>

      {/* Banner de aprovações pendentes */}
      {approvals.length > 0 && (
        <div className="border-b border-amber-500/40 bg-amber-950/40 px-4 py-2.5">
          {approvals.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-crt text-xs font-bold text-amber-300">
                  ⚠ APROVAÇÃO NECESSÁRIA: {a.action}
                </div>
                <pre className="mt-0.5 max-w-2xl overflow-x-auto font-crt text-xs text-amber-100/90">{a.detail}</pre>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => handleApproval(a.id, true)}
                  className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Aprovar
                </button>
                <button
                  onClick={() => handleApproval(a.id, false)}
                  className="rounded-md bg-red-600/80 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-500"
                >
                  Recusar
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Conteúdo principal */}
      <main className="min-h-0 flex-1 overflow-hidden">
        {tab === "chat" && (
          <div className="flex h-full">
            {/* Sidebar threads */}
            <aside className="hidden w-60 shrink-0 flex-col border-r border-[#232735] bg-[#0c0e13] md:flex">
              <div className="p-3">
                <button
                  onClick={async () => {
                    const res = await apiFetch<{ thread: ThreadRecord }>("/api/threads", {
                      method: "POST",
                      body: JSON.stringify({ title: "Nova conversa" })
                    });
                    setThreads((prev) => [res.thread, ...prev]);
                    setActiveThreadId(res.thread.id);
                  }}
                  className="w-full rounded-lg border border-[#ff3b30]/50 bg-[#ff3b30]/10 px-3 py-2 text-xs font-semibold text-[#ff6b63] hover:bg-[#ff3b30]/20"
                >
                  + Nova Thread
                </button>
              </div>
              <div className="flex-1 space-y-1 overflow-y-auto px-2 pb-3">
                {threads.map((t) => (
                  <div
                    key={t.id}
                    onClick={() => setActiveThreadId(t.id)}
                    className={`group flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-xs ${
                      activeThreadId === t.id
                        ? "bg-[#1a1e2a] text-white"
                        : "text-zinc-400 hover:bg-[#141720] hover:text-zinc-200"
                    }`}
                  >
                    <span className="truncate">{t.title}</span>
                    <button
                      onClick={async (e) => {
                        e.stopPropagation();
                        await apiFetch(`/api/threads/${t.id}`, { method: "DELETE" });
                        if (activeThreadId === t.id) setActiveThreadId(null);
                        void refreshThreads();
                      }}
                      className="hidden text-zinc-500 hover:text-red-400 group-hover:inline"
                      title="Excluir"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            </aside>

            {/* Área de conversa */}
            <section className="flex min-w-0 flex-1 flex-col">
              {/* Seletor rápido de modo Multi-Modelo */}
              {cfg && (
                <div className="flex flex-wrap items-center gap-2 border-b border-[#1d2130] bg-[#0d0f15] px-4 py-2 text-xs">
                  <span className="font-crt text-[10px] uppercase tracking-wider text-zinc-500">Cérebro:</span>
                  {(["auto", "manual", "council", "pipeline"] as RouterMode[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => updateConfig({ mode: m })}
                      title={MODE_LABELS[m].desc}
                      className={`rounded-md border px-2.5 py-1 transition ${
                        cfg.mode === m
                          ? "border-[#ff3b30] bg-[#ff3b30]/15 text-white"
                          : "border-[#252a39] bg-[#12151f] text-zinc-400 hover:text-zinc-200"
                      }`}
                    >
                      {MODE_LABELS[m].label}
                    </button>
                  ))}

                  {cfg.mode === "manual" && (
                    <select
                      value={cfg.activeProvider}
                      onChange={(e) => {
                        const prov = e.target.value as ProviderId;
                        const firstModel = health?.providers.find((p) => p.id === prov)?.models[0] ?? "";
                        void updateConfig({ activeProvider: prov, activeModel: firstModel });
                      }}
                      className="rounded-md border border-[#2a3040] bg-[#141824] px-2 py-1 text-xs text-zinc-100"
                    >
                      {health?.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label} {p.available ? "●" : "○"}
                        </option>
                      ))}
                    </select>
                  )}

                  {health?.bonsai?.installed && (
                    <div className="ml-auto flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateConfig({
                            mode: "manual",
                            activeProvider: "bonsai-local",
                            activeModel: "ternary-bonsai-2-9b"
                          })
                        }
                        title="Usar PrismML Ternary-Bonsai 9B 100% offline na RTX 2050 (inativa quando em repouso)"
                        className={`rounded-md border px-2 py-1 font-crt text-[10px] transition ${
                          cfg.mode === "manual" && cfg.activeProvider === "bonsai-local"
                            ? "border-emerald-500/70 bg-emerald-500/15 text-emerald-300"
                            : "border-[#252a39] bg-[#12151f] text-zinc-400 hover:text-zinc-200"
                        }`}
                      >
                        {health.bonsai.state === "awake"
                          ? `🌱 Bonsai Ativo${health.bonsai.lastTokPerSec ? ` · ${health.bonsai.lastTokPerSec}t/s` : ""}`
                          : health.bonsai.state === "starting"
                            ? "🌱 Acordando GPU..."
                            : "🌱 Offline (0 MB VRAM)"}
                      </button>
                      {health.bonsai.state !== "sleeping" && (
                        <button
                          type="button"
                          onClick={async () => {
                            await apiFetch("/api/bonsai/sleep", { method: "POST" });
                            await refreshHealth();
                            notify("Bonsai descarregado — VRAM da RTX 2050 liberada.");
                          }}
                          title="Hibernar IA local agora e liberar 100% da VRAM"
                          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1 font-crt text-[10px] text-amber-300 hover:bg-amber-500/20"
                        >
                          💤 Dormir
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Mensagens */}
              <div className="flex-1 space-y-4 overflow-y-auto p-4">
                {messages.length === 0 && (
                  <div className="mx-auto mt-10 max-w-xl rounded-2xl border border-[#232735] bg-[#10131a] p-6 text-center">
                    <img src="./assets/icon.png" alt="Null" className="pixel-canvas mx-auto mb-3 h-20 w-20" />
                    <h2 className="font-crt text-base font-bold text-white">NULL DOT PRONTO PARA AÇÃO</h2>
                    <p className="mt-1 text-xs text-zinc-400">
                      Peça para ler/editar arquivos, rodar comandos no terminal, abrir sites no Chrome, tirar print da tela, criar rotinas agendadas ou unir vários modelos no Modo Comitê/Pipeline.
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      {[
                        "Verifique o uso de RAM, disco e GPU do meu notebook",
                        "Liste meus projetos em ~/Documentos/Projetos",
                        "Tire um print da minha tela agora e descreva o que está aberto"
                      ].map((q) => (
                        <button
                          key={q}
                          onClick={() => setInput(q)}
                          className="rounded-lg border border-[#272c3d] bg-[#151924] px-3 py-1.5 text-left text-xs text-zinc-300 hover:border-[#ff3b30]/60"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {messages.map((m) => {
                  const meta = m.meta_json
                    ? (JSON.parse(m.meta_json) as {
                        mode?: string;
                        primary?: { provider: string; model: string; latencyMs: number };
                        reasoning?: string;
                        imagePreviewUrl?: string;
                        steps?: Array<{ tool: string; args: Record<string, unknown>; resultPreview: string }>;
                        contributions?: Array<{ roleLabel: string; content: string; latencyMs: number; error?: string }>;
                      })
                    : null;

                  return (
                    <div key={m.id} className={`flex ${m.role === "user" ? "justify-end" : "justify-start"}`}>
                      <div
                        className={`max-w-3xl rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                          m.role === "user"
                            ? "bg-[#ff3b30]/18 border border-[#ff3b30]/40 text-zinc-100"
                            : "bg-[#12151f] border border-[#242838] text-zinc-200"
                        }`}
                      >
                        {meta?.primary && (
                          <div className="mb-1.5 flex flex-wrap items-center gap-2 font-crt text-[10px] text-zinc-400">
                            <span className="rounded bg-[#1c2030] px-1.5 py-0.5 text-[#ff6b63]">
                              {meta.mode}
                            </span>
                            <span>
                              {meta.primary.provider} · {meta.primary.model} · {(meta.primary.latencyMs / 1000).toFixed(1)}s
                            </span>
                          </div>
                        )}

                        {meta?.reasoning && (
                          <details className="mb-2 rounded-lg border border-[#252a3a] bg-[#0b0d12] p-2 text-xs">
                            <summary className="cursor-pointer font-crt text-[11px] text-purple-300">
                              🧠 Ver raciocínio interno (Thinking)
                            </summary>
                            <div className="mt-1.5 whitespace-pre-wrap text-xs text-zinc-400">{meta.reasoning}</div>
                          </details>
                        )}

                        {meta?.steps && meta.steps.length > 0 && (
                          <details className="mb-2 rounded-lg border border-[#252a3a] bg-[#0b0d12] p-2 text-xs">
                            <summary className="cursor-pointer font-crt text-[11px] text-emerald-400">
                              ⚡ {meta.steps.length} ação(ões) autônoma(s) executada(s)
                            </summary>
                            <div className="mt-2 space-y-2">
                              {meta.steps.map((st, idx) => (
                                <div key={idx} className="border-t border-[#1c202e] pt-1.5 font-crt text-[11px]">
                                  <div className="text-zinc-200">{st.tool}</div>
                                  <pre className="mt-0.5 overflow-x-auto text-zinc-400">{st.resultPreview}</pre>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}

                        {meta?.imagePreviewUrl && (
                          <img
                            src={meta.imagePreviewUrl}
                            alt="Imagem enviada"
                            className="mb-2 max-h-64 rounded-xl border border-white/15 object-contain"
                          />
                        )}

                        <div className="whitespace-pre-wrap break-words">
                          {meta?.steps?.some(step => step.tool === "web_search")
                            ? m.content.split(/^(https?:\/\/[^\s]+)$/m).map((part, index) => index % 2 === 1
                              ? <a key={index} href={part} target="_blank" rel="noopener noreferrer" className="break-all text-sky-300 hover:underline">{part}</a>
                              : part)
                            : m.content}
                        </div>

                        {meta?.contributions && meta.contributions.length > 1 && (
                          <details className="mt-2.5 rounded-lg border border-[#252a3a] bg-[#0b0d12] p-2 text-xs">
                            <summary className="cursor-pointer font-crt text-[11px] text-sky-400">
                              🤝 Ver respostas individuais da União ({meta.contributions.length} etapas/modelos)
                            </summary>
                            <div className="mt-2 space-y-2.5">
                              {meta.contributions.map((c, idx) => (
                                <div key={idx} className="border-t border-[#1c202e] pt-2">
                                  <div className="font-crt text-[11px] font-semibold text-zinc-300">
                                    {c.roleLabel} {c.error ? `(erro: ${c.error})` : `(${(c.latencyMs / 1000).toFixed(1)}s)`}
                                  </div>
                                  {c.content && (
                                    <div className="mt-1 whitespace-pre-wrap text-xs text-zinc-400">{c.content}</div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    </div>
                  );
                })}

                {(sending || (liveStream && liveStream.threadId === activeThreadId)) && (
                  <div className="flex justify-start">
                    <div className="max-w-3xl rounded-2xl border border-emerald-500/35 bg-[#12151f] px-4 py-3 text-sm leading-relaxed text-zinc-200">
                      <div className="mb-1.5 flex items-center gap-2 font-crt text-[10px] text-emerald-400">
                        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
                        <span>
                          {liveStream?.threadId === activeThreadId && liveStream.status
                            ? liveStream.status
                            : liveStream?.threadId === activeThreadId && liveStream.content
                              ? "Respondendo ao vivo..."
                              : "Processando..."}
                        </span>
                      </div>

                      {liveStream?.threadId === activeThreadId && liveStream.reasoning && (
                        <details open={!liveStream.content} className="mb-2 rounded-lg border border-[#252a3a] bg-[#0b0d12] p-2 text-xs">
                          <summary className="cursor-pointer font-crt text-[11px] text-purple-300">
                            🧠 Raciocínio ao vivo
                          </summary>
                          <div className="mt-1.5 whitespace-pre-wrap text-xs text-zinc-400">
                            {liveStream.reasoning}
                          </div>
                        </details>
                      )}

                      {liveStream?.threadId === activeThreadId && liveStream.content ? (
                        <div className="whitespace-pre-wrap break-words">
                          {liveStream.content}
                          <span className="ml-0.5 inline-block animate-pulse text-emerald-400">▋</span>
                        </div>
                      ) : (
                        <div className="font-crt text-xs text-zinc-400">Aguardando resposta...</div>
                      )}
                    </div>
                  </div>
                )}
                <div ref={chatEndRef} />
              </div>

              {/* Input */}
              <form
                onSubmit={handleSend}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const file = e.dataTransfer?.files?.[0];
                  if (file) void processImageFile(file);
                }}
                className="border-t border-[#232735] bg-[#0e1016] p-3"
              >
                {attachedImage && (
                  <div className="mb-2 flex items-center gap-3 rounded-xl border border-[#2a2f40] bg-[#141722] p-2">
                    <img
                      src={attachedImage.previewUrl}
                      alt="Prévia do anexo"
                      className="h-14 w-14 rounded-lg border border-white/10 object-cover"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-xs font-medium text-zinc-200">{attachedImage.name}</div>
                      <div className="text-[11px] text-emerald-400">
                        Visão offline pronta (Bonsai mmproj-Q8_0 sob demanda)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedImage(null)}
                      className="rounded-lg border border-[#30364a] px-2 py-1 text-xs text-zinc-300 hover:bg-[#1f2433]"
                      title="Remover imagem"
                    >
                      ✕
                    </button>
                  </div>
                )}
                <div className="flex gap-2">
                  <input
                    ref={imageInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void processImageFile(file);
                      e.target.value = "";
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => imageInputRef.current?.click()}
                    disabled={sending}
                    title="Anexar print ou imagem (ou cole com Ctrl+V)"
                    className="rounded-xl border border-[#2a2f40] bg-[#141722] px-3 py-2.5 text-sm text-zinc-200 transition hover:border-emerald-400/60 hover:text-white disabled:opacity-40"
                  >
                    📷
                  </button>
                  <input
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onPaste={handleChatPaste}
                    placeholder="Peça uma tarefa, cole um print (Ctrl+V) ou use /pesquisar..."
                    className="min-w-0 flex-1 rounded-xl border border-[#2a2f40] bg-[#141722] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#ff3b30]"
                  />
                  <button
                    type="submit"
                    disabled={sending || (!input.trim() && !attachedImage)}
                    className="rounded-xl bg-[#ff3b30] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#ff5147] disabled:opacity-40"
                  >
                    Enviar
                  </button>
                </div>
              </form>
            </section>
          </div>
        )}

        {tab === "models" && cfg && health && (
          <div className="h-full space-y-5 overflow-y-auto p-5">
            {health.bonsai && (
              <div className="rounded-xl border border-emerald-500/35 bg-[#0e1514] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-crt text-xs font-bold uppercase tracking-wider text-emerald-400">
                      🌱 PrismML Ternary-Bonsai 2 · 9B (100% Offline · Sob Demanda na RTX 2050)
                    </h3>
                    <p className="mt-0.5 text-xs text-zinc-300">
                      Compressão ternária (~1,86 GiB + visão sob demanda). Fica <strong>desligada (0 MB VRAM/RAM)</strong> em repouso e acorda só quando você fala com o Null Dot.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-1 font-crt text-[10px] ${
                        health.bonsai.state === "awake"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : health.bonsai.state === "starting"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-zinc-800 text-zinc-300"
                      }`}
                    >
                      {health.bonsai.state === "awake"
                        ? `ATIVA NA GPU (PID ${health.bonsai.pid}${health.bonsai.visionLoaded ? " · VISÃO ON" : ""})`
                        : health.bonsai.state === "starting"
                          ? "ACORDANDO NA GPU..."
                          : "DORMINDO · 0 MB VRAM"}
                    </span>
                    {health.bonsai.state !== "sleeping" && (
                      <button
                        onClick={async () => {
                          await apiFetch("/api/bonsai/sleep", { method: "POST" });
                          await refreshHealth();
                          notify("IA local colocada para dormir — VRAM zerada.");
                        }}
                        className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1 font-crt text-xs text-amber-200 hover:bg-amber-500/25"
                      >
                        💤 Dormir agora
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">Auto-hibernar após inatividade</label>
                    <select
                      value={cfg.bonsaiIdleSec ?? 180}
                      onChange={(e) => void updateConfig({ bonsaiIdleSec: Number(e.target.value) })}
                      className="w-full rounded-lg border border-[#2a3836] bg-[#0a0f0e] px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value={0}>Imediato logo após cada resposta (0s)</option>
                      <option value={60}>Após 1 minuto sem uso</option>
                      <option value={180}>Após 3 minutos sem uso (Recomendado)</option>
                      <option value={300}>Após 5 minutos sem uso</option>
                      <option value={600}>Após 10 minutos sem uso</option>
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-xs text-zinc-400">Modo de Raciocínio (Thinking)</label>
                    <select
                      value={cfg.bonsaiThinking ?? "auto"}
                      onChange={(e) =>
                        void updateConfig({ bonsaiThinking: e.target.value as "auto" | "on" | "off" })
                      }
                      className="w-full rounded-lg border border-[#2a3836] bg-[#0a0f0e] px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="auto">Automático (Pensa em código/diagnóstico, direto no resto)</option>
                      <option value="on">Sempre pensar passo a passo (Mais esperto)</option>
                      <option value="off">Direto sem thinking (~48 tok/s instantâneo)</option>
                    </select>
                  </div>

                  <div className="flex flex-col justify-end">
                    <button
                      onClick={() =>
                        void updateConfig({
                          mode: "manual",
                          activeProvider: "bonsai-local",
                          activeModel: "ternary-bonsai-2-9b"
                        })
                      }
                      className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      {cfg.mode === "manual" && cfg.activeProvider === "bonsai-local"
                        ? "✓ Ativo como Cérebro Principal"
                        : "Definir como Cérebro Principal"}
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {health.providers.map((p) => {
                const inCouncil = cfg.councilMembers.some((m) => m.provider === p.id);
                return (
                  <div key={p.id} className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">{p.label}</span>
                      <span
                        className={`rounded-full px-2 py-0.5 font-crt text-[10px] ${
                          p.available ? "bg-emerald-500/15 text-emerald-400" : "bg-zinc-700/40 text-zinc-400"
                        }`}
                      >
                        {p.available ? "ONLINE" : "INATIVO"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-400">{p.reason}</p>
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <button
                        onClick={() => toggleCouncilMember(p.id, p.models[0] ?? "")}
                        className={`rounded-md border px-2.5 py-1 text-xs ${
                          inCouncil
                            ? "border-[#ff3b30] bg-[#ff3b30]/15 text-[#ff8680]"
                            : "border-[#2a3040] text-zinc-400 hover:text-white"
                        }`}
                      >
                        {inCouncil ? "✓ No Comitê União" : "+ Incluir na União"}
                      </button>
                      <button
                        onClick={() => updateConfig({ mode: "manual", activeProvider: p.id, activeModel: p.models[0] ?? "" })}
                        className="rounded-md bg-[#1a1f2e] px-2.5 py-1 text-xs text-zinc-200 hover:bg-[#252c40]"
                      >
                        Usar agora
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Chaves API locais */}
            <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
              <h3 className="font-crt text-xs font-bold uppercase tracking-wider text-[#ff6b63]">
                Chaves de API (salvas apenas localmente em ~/.null-dot/secrets.json)
              </h3>
              <div className="mt-3 grid gap-3 md:grid-cols-2">
                {(
                  [
                    ["openaiApiKey", "OpenAI API Key", health.secretsConfigured.openai],
                    ["geminiApiKey", "Google Gemini API Key", health.secretsConfigured.gemini],
                    ["anthropicApiKey", "Anthropic Claude API Key", health.secretsConfigured.anthropic],
                    ["openrouterApiKey", "OpenRouter API Key (DeepSeek/Qwen/Llama)", health.secretsConfigured.openrouter]
                  ] as const
                ).map(([field, label, configured]) => (
                  <div key={field}>
                    <label className="mb-1 flex items-center justify-between text-xs text-zinc-300">
                      <span>{label}</span>
                      {configured && <span className="font-crt text-[10px] text-emerald-400">✓ salva</span>}
                    </label>
                    <input
                      type="password"
                      value={secretForm[field]}
                      onChange={(e) => setSecretForm((prev) => ({ ...prev, [field]: e.target.value }))}
                      placeholder={configured ? "•••••••• (preencha para substituir)" : "Cole a chave aqui..."}
                      className="w-full rounded-lg border border-[#2a3040] bg-[#0b0d13] px-3 py-2 text-xs text-white"
                    />
                  </div>
                ))}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-zinc-400">
                  Para Ollama 100% local na RTX 2050 (4GB): <code className="font-crt text-zinc-200">curl -fsSL https://ollama.com/install.sh | sh && ollama pull qwen2.5:3b</code>
                </span>
                <button
                  onClick={saveApiKeys}
                  className="rounded-lg bg-[#ff3b30] px-4 py-2 text-xs font-semibold text-white hover:bg-[#ff5147]"
                >
                  Salvar Chaves
                </button>
              </div>
            </div>

            {/* Configuração do Pipeline União */}
            <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
              <h3 className="font-crt text-xs font-bold uppercase tracking-wider text-sky-400">
                Pipeline União (Planejador → Executor → Revisor)
              </h3>
              <div className="mt-3 grid gap-3 md:grid-cols-3">
                {(["planner", "executor", "reviewer"] as const).map((stage) => (
                  <div key={stage} className="rounded-lg border border-[#232735] bg-[#0c0e14] p-3">
                    <div className="mb-2 font-crt text-xs uppercase text-zinc-300">{stage}</div>
                    <select
                      value={cfg.pipelineStages[stage].provider}
                      onChange={(e) => {
                        const prov = e.target.value as ProviderId;
                        const model = health.providers.find((p) => p.id === prov)?.models[0] ?? "";
                        void updateConfig({
                          pipelineStages: { ...cfg.pipelineStages, [stage]: { provider: prov, model } }
                        });
                      }}
                      className="w-full rounded border border-[#2a3040] bg-[#141824] px-2 py-1.5 text-xs text-white"
                    >
                      {health.providers.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "autonomy" && cfg && health && (
          <div className="h-full space-y-5 overflow-y-auto p-5">
            {/* Capacidades do sistema */}
            <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-crt text-xs font-bold uppercase tracking-wider text-[#ff6b63]">
                  Ferramentas Locais no Ubuntu 26.04 Wayland
                </h3>
                <button
                  onClick={async () => {
                    try {
                      const res = await apiFetch<{ path: string; dataUrl: string }>("/api/tools/screenshot", {
                        method: "POST"
                      });
                      setShotPreview(res.dataUrl);
                      notify(`Screenshot capturado: ${res.path}`);
                    } catch (err) {
                      notify(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="rounded-lg border border-[#2c3244] bg-[#181c28] px-3 py-1.5 text-xs text-zinc-100 hover:border-[#ff3b30]"
                >
                  📸 Testar Captura Wayland
                </button>
              </div>

              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {Object.entries(health.capabilities).map(([name, cap]) => (
                  <div key={name} className="rounded-lg border border-[#222636] bg-[#0b0d13] p-2.5 font-crt text-xs">
                    <div className="flex items-center justify-between">
                      <span>{name}</span>
                      <span className={cap.ok ? "text-emerald-400" : "text-zinc-500"}>{cap.ok ? "OK" : "OFF"}</span>
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap gap-5 text-xs">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={cfg.sandboxShell}
                    onChange={(e) => updateConfig({ sandboxShell: e.target.checked })}
                  />
                  <span>Isolar comandos de terminal com Bubblewrap (`bwrap`)</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={cfg.requireApprovalDestructive}
                    onChange={(e) => updateConfig({ requireApprovalDestructive: e.target.checked })}
                  />
                  <span>Exigir aprovação humana para comandos sensíveis / mouse / sobrescrita</span>
                </label>
              </div>

              {shotPreview && (
                <img src={shotPreview} alt="Screenshot" className="mt-3 max-h-56 rounded-lg border border-[#2a3040]" />
              )}
            </div>

            {/* Diretrizes Manuais do Assistente */}
            <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-crt text-xs font-bold uppercase tracking-wider text-purple-300">
                    Diretrizes Manuais do Assistente
                  </h3>
                  <p className="mt-0.5 text-xs text-zinc-400">
                    Arquivo <code className="font-crt text-zinc-300">{guidelinesPath}</code>. Sem regras fixas no código: o que você escrever aqui entra direto no topo do prompt na próxima mensagem.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={savingGuidelines || (!guidelines && !guidelinesDirty)}
                    onClick={async () => {
                      setSavingGuidelines(true);
                      try {
                        await apiFetch("/api/guidelines", {
                          method: "PUT",
                          body: JSON.stringify({ content: "" })
                        });
                        setGuidelines("");
                        setGuidelinesDirty(false);
                        notify("Diretrizes limpas (em branco).");
                      } finally {
                        setSavingGuidelines(false);
                      }
                    }}
                    className="rounded-lg border border-[#2c3244] bg-[#181c28] px-3 py-1.5 text-xs text-zinc-300 hover:border-red-500/50 hover:text-red-300 disabled:opacity-40"
                  >
                    Deixar em branco
                  </button>
                  <button
                    type="button"
                    disabled={savingGuidelines}
                    onClick={async () => {
                      setSavingGuidelines(true);
                      try {
                        await apiFetch("/api/guidelines", {
                          method: "PUT",
                          body: JSON.stringify({ content: guidelines })
                        });
                        setGuidelinesDirty(false);
                        notify("Diretrizes salvas — já valem na próxima mensagem.");
                      } finally {
                        setSavingGuidelines(false);
                      }
                    }}
                    className="rounded-lg bg-purple-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 disabled:opacity-40"
                  >
                    {savingGuidelines ? "Salvando..." : guidelinesDirty ? "Salvar Diretrizes *" : "Salvar Diretrizes"}
                  </button>
                </div>
              </div>
              <textarea
                rows={7}
                value={guidelines}
                onChange={(e) => {
                  setGuidelines(e.target.value);
                  setGuidelinesDirty(true);
                }}
                placeholder="(Em branco) Escreva aqui as diretrizes, personalidade, nome e regras do seu assistente..."
                className="mt-3 w-full rounded-lg border border-[#2a3040] bg-[#0b0d13] p-3 font-crt text-xs leading-relaxed text-zinc-100 outline-none focus:border-purple-400"
              />
            </div>

            {/* Memórias + Agendamentos + Skills */}
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
                <h3 className="font-crt text-xs font-bold uppercase text-emerald-400">Memória Persistente (SQLite)</h3>
                <div className="mt-2 flex gap-2">
                  <input
                    value={newMem.content}
                    onChange={(e) => setNewMem((p) => ({ ...p, content: e.target.value }))}
                    placeholder="Adicionar fato ou preferência..."
                    className="min-w-0 flex-1 rounded-lg border border-[#2a3040] bg-[#0b0d13] px-2.5 py-1.5 text-xs"
                  />
                  <button
                    onClick={async () => {
                      if (!newMem.content.trim()) return;
                      await apiFetch("/api/memories", { method: "POST", body: JSON.stringify(newMem) });
                      setNewMem({ content: "", category: "preferencia" });
                      void refreshAutonomy();
                    }}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    Salvar
                  </button>
                </div>
                <div className="mt-3 max-h-52 space-y-1.5 overflow-y-auto">
                  {memories.map((m) => (
                    <div key={m.id} className="flex items-center justify-between rounded bg-[#0c0e14] px-2.5 py-1.5 text-xs">
                      <span className="text-zinc-300">[{m.category}] {m.content}</span>
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/memories/${m.id}`, { method: "DELETE" });
                          void refreshAutonomy();
                        }}
                        className="text-zinc-500 hover:text-red-400"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
                <h3 className="font-crt text-xs font-bold uppercase text-amber-400">Rotinas Agendadas (Cron)</h3>
                <div className="mt-2 grid gap-2">
                  <div className="flex gap-2">
                    <input
                      value={newSchedule.name}
                      onChange={(e) => setNewSchedule((p) => ({ ...p, name: e.target.value }))}
                      placeholder="Nome (ex: Resumo matinal)"
                      className="min-w-0 flex-1 rounded-lg border border-[#2a3040] bg-[#0b0d13] px-2.5 py-1.5 text-xs"
                    />
                    <input
                      value={newSchedule.cron_expr}
                      onChange={(e) => setNewSchedule((p) => ({ ...p, cron_expr: e.target.value }))}
                      placeholder="0 8 * * *"
                      className="w-28 rounded-lg border border-[#2a3040] bg-[#0b0d13] px-2.5 py-1.5 font-crt text-xs"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      value={newSchedule.prompt}
                      onChange={(e) => setNewSchedule((p) => ({ ...p, prompt: e.target.value }))}
                      placeholder="Instrução para o Null executar no horário..."
                      className="min-w-0 flex-1 rounded-lg border border-[#2a3040] bg-[#0b0d13] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      onClick={async () => {
                        if (!newSchedule.name || !newSchedule.prompt) return;
                        await apiFetch("/api/schedules", { method: "POST", body: JSON.stringify(newSchedule) });
                        setNewSchedule({ name: "", cron_expr: "0 8 * * *", prompt: "" });
                        void refreshAutonomy();
                      }}
                      className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      Criar
                    </button>
                  </div>
                </div>
                <div className="mt-3 max-h-44 space-y-1.5 overflow-y-auto">
                  {schedules.map((s) => (
                    <div key={s.id} className="flex items-center justify-between rounded bg-[#0c0e14] px-2.5 py-1.5 text-xs">
                      <div>
                        <span className="font-semibold text-zinc-200">{s.name}</span>{" "}
                        <span className="font-crt text-[10px] text-amber-300">[{s.cron_expr}]</span>
                      </div>
                      <button
                        onClick={async () => {
                          await apiFetch(`/api/schedules/${s.id}`, { method: "DELETE" });
                          void refreshAutonomy();
                        }}
                        className="text-zinc-500 hover:text-red-400"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Skills */}
            <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
              <h3 className="font-crt text-xs font-bold uppercase text-sky-400">Skills (~/.null-dot/skills/*.md)</h3>
              <div className="mt-2 grid gap-2 md:grid-cols-3">
                <input
                  value={newSkill.name}
                  onChange={(e) => setNewSkill((p) => ({ ...p, name: e.target.value }))}
                  placeholder="nome-da-skill.md"
                  className="rounded-lg border border-[#2a3040] bg-[#0b0d13] px-2.5 py-1.5 font-crt text-xs"
                />
                <input
                  value={newSkill.content}
                  onChange={(e) => setNewSkill((p) => ({ ...p, content: e.target.value }))}
                  placeholder="Instruções em Markdown..."
                  className="rounded-lg border border-[#2a3040] bg-[#0b0d13] px-2.5 py-1.5 text-xs"
                />
                <button
                  onClick={async () => {
                    if (!newSkill.name || !newSkill.content) return;
                    await apiFetch("/api/skills", { method: "POST", body: JSON.stringify(newSkill) });
                    setNewSkill({ name: "", content: "" });
                    void refreshAutonomy();
                  }}
                  className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  Salvar Skill
                </button>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {skills.map((sk) => (
                  <span key={sk.name} className="rounded-md border border-[#262b3b] bg-[#0c0e14] px-2.5 py-1 font-crt text-xs text-zinc-300">
                    {sk.name}
                  </span>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "remote" && cfg && health && (
          <div className="h-full space-y-5 overflow-y-auto p-5">
            <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-crt text-xs font-bold uppercase tracking-wider text-cyan-400">
                  Personagem Mini-vnz1nxz (Cópia Isolada) & Roupas
                </h3>
                <button
                  onClick={async () => {
                    try {
                      const res = await apiFetch<{ copied: string[] }>("/api/pet/sync-copy", { method: "POST" });
                      notify(`Cópia atualizada com ${res.copied.length} arquivo(s) da pasta do GPT!`);
                    } catch (err) {
                      notify(err instanceof Error ? err.message : String(err));
                    }
                  }}
                  className="rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1 text-xs font-medium text-cyan-300 hover:bg-cyan-500/20"
                >
                  ↻ Puxar nova cópia da pasta do GPT
                </button>
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                Trabalhando em cópia isolada em <code className="font-crt text-zinc-300">assets/mini-vnz1nxz-copia/</code> (acervo organizado em <code className="font-crt text-zinc-300">acervo-personagens/</code>).
              </p>

              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {(
                  [
                    ["vnz-auto", "Automático", "Casual passeando · Digital no PC"],
                    ["vnz-digital", "Modo Digital", "Moletom tech ciano/roxo"],
                    ["vnz-casual", "Modo Casual", "Camiseta creme & jeans"],
                    ["null-signal", "Null Signal", "Robô CRT clássico"]
                  ] as const
                ).map(([id, title, desc]) => (
                  <button
                    key={id}
                    onClick={() => updateConfig({ petSkin: id })}
                    className={`rounded-lg border p-2.5 text-left transition ${
                      cfg.petSkin === id
                        ? "border-cyan-400 bg-cyan-500/15 text-white"
                        : "border-[#2a3040] bg-[#0c0e15] text-zinc-300 hover:border-zinc-500"
                    }`}
                  >
                    <div className="font-crt text-xs font-semibold">{title}</div>
                    <div className="mt-0.5 text-[11px] text-zinc-400">{desc}</div>
                  </button>
                ))}
              </div>

              <div className="mt-4">
                <div className="mb-2 font-crt text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                  Atividade do Mascote
                </div>
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {(
                    [
                      ["walk", "🚶 Andando", "Livre em todos os monitores"],
                      ["study", "⏱️ Modo Estudo", "Plaquinha cronômetro na mão"],
                      ["pc", "💻 No Computador", "Mesa + notebook (Digital)"],
                      ["devotional", "📖 Devocional", "Leitura com Bíblia aberta"],
                      ["prayer", "🙏 Oração", "Olhos fechados + aura calma"],
                      ["bed", "🛏️ Cama", "Descanso aconchegante Zzz"]
                    ] as Array<[PetActivity, string, string]>
                  ).map(([act, label, desc]) => {
                    const active = (cfg.petActivity ?? "walk") === act;
                    return (
                      <button
                        key={act}
                        onClick={async () => {
                          try {
                            const res = await apiFetch<{ studyTimer?: StudyTimerState }>("/api/pet/activity", {
                              method: "POST",
                              body: JSON.stringify({ activity: act })
                            });
                            setHealth((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    config: { ...prev.config, petActivity: act },
                                    studyTimer: res.studyTimer ?? prev.studyTimer
                                  }
                                : prev
                            );
                            notify(`Atividade alterada: ${label}`);
                          } catch (err) {
                            notify(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className={`rounded-lg border p-2.5 text-left transition ${
                          active
                            ? "border-cyan-400 bg-cyan-500/15 text-white shadow"
                            : "border-[#2a3040] bg-[#0c0e15] text-zinc-300 hover:border-zinc-500"
                        }`}
                      >
                        <div className="font-crt text-xs font-semibold">{label}</div>
                        <div className="mt-0.5 text-[11px] text-zinc-400">{desc}</div>
                      </button>
                    );
                  })}
                </div>

                {cfg.petActivity === "study" && health.studyTimer && (
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan-500/40 bg-[#0b101d] px-3.5 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <span
                        className={`inline-block h-2.5 w-2.5 rounded-full ${
                          health.studyTimer.running ? "animate-pulse bg-emerald-400" : "bg-amber-400"
                        }`}
                      />
                      <span className="font-crt text-base font-bold tracking-wider text-cyan-200">
                        {formatStudyClock(
                          Math.floor(
                            (health.studyTimer.accumulatedMs +
                              (health.studyTimer.running && health.studyTimer.startedAt
                                ? Math.max(0, studyClockNow - health.studyTimer.startedAt)
                                : 0)) /
                              1000
                          )
                        )}
                      </span>
                      <span className="text-xs text-zinc-400">
                        {health.studyTimer.running ? "Cronômetro rodando" : "Pausado"}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        onClick={async () => {
                          const res = await apiFetch<{ studyTimer: StudyTimerState }>("/api/pet/study", {
                            method: "POST",
                            body: JSON.stringify({ action: "toggle" })
                          });
                          setHealth((prev) => (prev ? { ...prev, studyTimer: res.studyTimer } : prev));
                        }}
                        className="rounded-lg border border-cyan-500/40 bg-cyan-500/15 px-3 py-1 font-crt text-xs text-cyan-200 hover:bg-cyan-500/25"
                      >
                        {health.studyTimer.running ? "⏸️ Pausar" : "▶️ Continuar"}
                      </button>
                      <button
                        onClick={async () => {
                          const res = await apiFetch<{ studyTimer: StudyTimerState }>("/api/pet/study", {
                            method: "POST",
                            body: JSON.stringify({ action: "reset" })
                          });
                          setHealth((prev) => (prev ? { ...prev, studyTimer: res.studyTimer } : prev));
                          notify("Cronômetro zerado para 00:00.");
                        }}
                        className="rounded-lg border border-[#2a3040] bg-[#131826] px-3 py-1 font-crt text-xs text-zinc-200 hover:border-zinc-400"
                      >
                        🔄 Zerar
                      </button>
                      <button
                        onClick={async () => {
                          const res = await apiFetch<{ totalMs: number; studyTimer: StudyTimerState }>("/api/pet/study", {
                            method: "POST",
                            body: JSON.stringify({ action: "stop" })
                          });
                          setHealth((prev) =>
                            prev
                              ? { ...prev, config: { ...prev.config, petActivity: "walk" }, studyTimer: res.studyTimer }
                              : prev
                          );
                          notify(`Estudo encerrado: ${formatStudySummary(Math.floor(res.totalMs / 1000))} de foco!`);
                        }}
                        className="rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-1 font-crt text-xs text-rose-200 hover:bg-rose-500/25"
                      >
                        ⏹️ Encerrar Estudo
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="mt-4 flex flex-col gap-2">
                {cfg.petSkin === "null-signal" && (
                  <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    <strong>Modo clássico Null Signal ativo:</strong> a Rotina Viva, Escalada de Tela e as ações rápidas abaixo são exclusivas do <strong>Mini-vnz1nxz</strong> (Automático, Digital ou Casual).
                  </div>
                )}
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={cfg.petWalking}
                    onChange={(e) => updateConfig({ petWalking: e.target.checked })}
                  />
                  <span>Andar autonomamente pela barra inferior (todos os monitores)</span>
                </label>
                <label
                  title={cfg.petSkin === "null-signal" ? "Exclusivo do Mini-vnz1nxz (Digital/Casual)" : undefined}
                  className={`flex items-center gap-2 text-xs ${cfg.petSkin === "null-signal" ? "cursor-not-allowed opacity-50" : ""}`}
                >
                  <input
                    type="checkbox"
                    disabled={cfg.petSkin === "null-signal"}
                    checked={cfg.petRoutineEnabled !== false}
                    onChange={(e) => updateConfig({ petRoutineEnabled: e.target.checked })}
                  />
                  <span>
                    <strong>Rotina Viva Automática</strong> — bebe água, senta e lê, ouve música, treina, troca de roupa e boceja{" "}
                    <span className="text-zinc-400">(Mini-vnz1nxz)</span>
                  </span>
                </label>
                <label
                  title={cfg.petSkin === "null-signal" ? "Exclusivo do Mini-vnz1nxz (Digital/Casual)" : undefined}
                  className={`flex items-center gap-2 text-xs ${cfg.petSkin === "null-signal" ? "cursor-not-allowed opacity-50" : ""}`}
                >
                  <input
                    type="checkbox"
                    disabled={cfg.petSkin === "null-signal"}
                    checked={cfg.petClimbEnabled !== false}
                    onChange={(e) => updateConfig({ petClimbEnabled: e.target.checked })}
                  />
                  <span>
                    <strong>Escalar Palavras &amp; Janelas da Tela</strong> — explora e escala textos/bordas quando a página está parada{" "}
                    <span className="text-zinc-400">(Mini-vnz1nxz)</span>
                  </span>
                </label>
                <label className="flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={cfg.petTaskReminders !== false}
                    onChange={(e) => updateConfig({ petTaskReminders: e.target.checked })}
                  />
                  <span>
                    <strong>Lembretes do TaskHub nos Balões</strong> — avisa tarefas pendentes e conclui no TaskHub quando você responder &ldquo;Já fiz ✓&rdquo;
                  </span>
                </label>
              </div>

              <div className="mt-4">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-crt text-[11px] font-bold uppercase tracking-wider text-zinc-300">
                    Ações Rápidas da Rotina Viva (Mini-vnz1nxz)
                  </span>
                  {cfg.petSkin === "null-signal" && (
                    <span className="font-crt text-[10px] text-amber-300">
                      Troque para Mini-vnz1nxz (Automático/Digital/Casual) para usar
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      ["drink", "💧 Água", "Beber água agora"],
                      ["read", "📚 Ler", "Sentar e ler um livro"],
                      ["music", "🎧 Música", "Colocar fone e curtir música"],
                      ["nap", "😴 Cochilo c/ Música", "Cochilar de fone ouvindo som calmo"],
                      ["watch-movie", "🍿 Assistir Filme", "Deitar com pipoca assistindo filme/vídeo"],
                      ["biceps", "💪 Bíceps", "Fazer rosca bíceps com haltere"],
                      ["pushup", "🏋️ Flexão", "Fazer flexões no chão"],
                      ["climb", "🧗 Escalar Tela", "Analisar e escalar palavras/janelas da tela agora"],
                      ["wardrobe", "👕 Trocar Roupa", "Trocar roupa com efeito brilhante"],
                      ["yawn", "🥱 Bocejar", "Bocejar/espreguiçar"]
                    ] as const
                  ).map(([action, label, title]) => {
                    const disabled = cfg.petSkin === "null-signal";
                    return (
                      <button
                        key={action}
                        type="button"
                        disabled={disabled}
                        title={disabled ? "Exclusivo do Mini-vnz1nxz (Digital/Casual)" : title}
                        onClick={async () => {
                          if (disabled) return;
                          try {
                            const res = await apiFetch<{ ok?: boolean; ignored?: boolean; reason?: string }>(
                              "/api/pet/routine-action",
                              {
                                method: "POST",
                                body: JSON.stringify({ action })
                              }
                            );
                            if (res.ignored) {
                              notify(res.reason || "Exclusivo do Mini-vnz1nxz (Digital/Casual).");
                            } else {
                              notify(`Ação acionada: ${label}`);
                            }
                          } catch (err) {
                            notify(err instanceof Error ? err.message : String(err));
                          }
                        }}
                        className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 font-crt text-xs text-cyan-200 transition hover:border-cyan-400 hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:border-zinc-700 disabled:bg-zinc-800/40 disabled:text-zinc-500 disabled:opacity-60"
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {["idle", "running-right", "running-left", "waving", "jumping", "running", "waiting", "review", "failed"].map(
                  (st) => (
                    <button
                      key={st}
                      onClick={() =>
                        apiFetch("/api/pet/state", {
                          method: "POST",
                          body: JSON.stringify({ state: st, bubble: st === "idle" ? "" : `Modo: ${st}` })
                        })
                      }
                      className="rounded-lg border border-[#2a3040] bg-[#0d1017] px-3 py-1.5 font-crt text-xs hover:border-cyan-400"
                    >
                      {st}
                    </button>
                  )
                )}
              </div>
              <p className="mt-3 text-xs leading-relaxed text-zinc-400">
                Controles do Mini-vnz1nxz: <strong>passe o mouse</strong> para atenção 360° · <strong>faça carinho</strong> passando o mouse devagar na cabeça dele (sobe coraçãozinho!) · <strong>deixe o mouse parado acima da cabeça</strong> e ele tenta roubar o ponteiro · <strong>arraste e chacoalhe</strong> livremente entre todos os monitores (suor, estrelinhas e tontura ao cair!) · <strong>1 clique</strong> alterna rápido entre PC e Andar · <strong>botão direito</strong> abre o menu rápido de atividades e roupas · <strong>duplo clique</strong> (ou clique no balão de fala / <code className="font-crt text-zinc-200">Ctrl+Shift+Espaço</code>) abre este painel.
              </p>
            </div>

            <div className="rounded-xl border border-[#242838] bg-[#11141d] p-4">
              <h3 className="font-crt text-xs font-bold uppercase tracking-wider text-emerald-400">
                Acesso Remoto pelo Celular (Tailscale)
              </h3>
              <p className="mt-1 text-xs text-zinc-400">
                Abra este link no navegador do seu celular conectado à sua conta Tailscale — protegido por token privado local:
              </p>
              <div className="mt-3 rounded-lg border border-[#232735] bg-[#090b10] p-3 font-crt text-xs text-emerald-300 break-all">
                {health.remote.url ?? `Tailscale offline — acesso local em http://127.0.0.1:${health.remote.port}`}
              </div>
              {health.remote.url && (
                <button
                  onClick={() => {
                    navigator.clipboard.writeText(health.remote.url!);
                    notify("Link remoto copiado!");
                  }}
                  className="mt-2.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Copiar Link Remoto
                </button>
              )}
            </div>
          </div>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-4 right-4 rounded-xl border border-[#ff3b30]/60 bg-[#12141d] px-4 py-2.5 text-xs text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
