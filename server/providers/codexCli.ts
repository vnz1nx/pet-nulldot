import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChatMessage, LLMResponse } from "./types.js";

const CODEX_PATHS = ["/usr/bin/codex", "/usr/lib/chatgpt/resources/codex"];

export function findCodexBinary(): string | null {
  for (const p of CODEX_PATHS) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export async function callCodexCli(params: {
  model?: string;
  messages: ChatMessage[];
  timeoutMs?: number;
}): Promise<LLMResponse> {
  const bin = findCodexBinary();
  if (!bin) {
    throw new Error("Codex CLI não encontrado em /usr/bin/codex.");
  }

  const started = Date.now();
  const outFile = path.join(os.tmpdir(), `null-dot-codex-${Date.now()}-${Math.random().toString(36).slice(2)}.txt`);

  // Consolida contexto em um prompt estruturado para `codex exec`
  const promptText = params.messages
    .map((m) => `[${m.role.toUpperCase()}]\n${m.content}`)
    .join("\n\n---\n\n");

  const args = [
    "exec",
    "--skip-git-repo-check",
    "--sandbox",
    "read-only",
    "--output-last-message",
    outFile
  ];
  if (params.model && params.model !== "codex-default") {
    args.push("-m", params.model);
  }
  args.push("-");

  return new Promise<LLMResponse>((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: os.homedir(),
      env: process.env,
      stdio: ["pipe", "pipe", "pipe"]
    });

    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      reject(new Error("[codex-cli] Tempo limite excedido ao aguardar resposta do Codex CLI."));
    }, params.timeoutMs ?? 120_000);

    child.stdout.on("data", (d) => {
      stdout += d.toString("utf-8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf-8");
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      let finalContent = "";
      if (fs.existsSync(outFile)) {
        try {
          finalContent = fs.readFileSync(outFile, "utf-8").trim();
          fs.unlinkSync(outFile);
        } catch {
          // ignora erro de leitura/limpeza
        }
      }
      if (!finalContent) {
        finalContent = stdout.trim();
      }
      if (code !== 0 && !finalContent) {
        reject(new Error(`[codex-cli] Código ${code}: ${stderr.slice(-500) || "falha sem detalhe"}`));
        return;
      }
      resolve({
        provider: "codex-cli",
        model: params.model || "codex-default",
        content: finalContent,
        latencyMs: Date.now() - started
      });
    });

    child.stdin.write(promptText);
    child.stdin.end();
  });
}
