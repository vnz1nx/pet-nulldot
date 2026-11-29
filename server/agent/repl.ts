import vm from "node:vm";
import { closeDesktopApp, listInstalledApps, openDesktopApp, openFileOrPath } from "./applications.js";
import { directTools } from "./tools.js";

/**
 * NodeREPL persistente inspirado no `cua_repl` do ChatGPT Desktop.
 * Permite ao agente encadear várias ações + leituras de estado em um único bloco JS.
 */
class PersistentDotRepl {
  private context: vm.Context;
  private logs: string[] = [];

  constructor() {
    this.context = this.createFreshContext();
  }

  private createFreshContext(): vm.Context {
    const write = (...args: unknown[]) => {
      this.logs.push(
        args
          .map((a) => (typeof a === "string" ? a : JSON.stringify(a, null, 2)))
          .join(" ")
      );
    };

    const dotApi = {
      fs: {
        read: directTools.fsRead,
        write: directTools.fsWrite,
        edit: directTools.fsEdit,
        append: directTools.fsAppend,
        find: directTools.fsFind,
        list: directTools.fsList,
        search: directTools.fsSearch
      },
      app: {
        open: openDesktopApp,
        close: closeDesktopApp,
        list: listInstalledApps
      },
      openPath: openFileOrPath,
      shell: directTools.shellExec,
      browser: directTools.browser,
      desktop: {
        screenshot: directTools.desktopScreenshot,
        input: directTools.desktopInput
      },
      memory: {
        save: directTools.memorySave,
        delete: directTools.memoryDelete,
        list: directTools.memoryList
      },
      skills: {
        list: directTools.skillList,
        read: directTools.skillRead,
        save: directTools.skillSave
      },
      schedule: {
        create: directTools.scheduleCreate,
        list: directTools.scheduleList,
        delete: directTools.scheduleDelete
      },
      write
    };

    return vm.createContext({
      dot: dotApi,
      console: { log: write, warn: write, error: write },
      setTimeout,
      clearTimeout,
      fetch,
      URL
    });
  }

  reset(): string {
    this.logs = [];
    this.context = this.createFreshContext();
    return "NodeREPL resetado com sucesso.";
  }

  async evalJs(code: string): Promise<string> {
    this.logs = [];
    const wrapped = `(async () => {\n${code}\n})()`;
    try {
      const script = new vm.Script(wrapped, { filename: "null-dot-repl.js" });
      const result = await script.runInContext(this.context, { timeout: 25_000 });
      const parts: string[] = [];
      if (this.logs.length > 0) parts.push(this.logs.join("\n"));
      if (result !== undefined) {
        parts.push(typeof result === "string" ? result : JSON.stringify(result, null, 2));
      }
      return (parts.join("\n") || "(executado sem retorno)").slice(0, 14000);
    } catch (err) {
      return `Erro no REPL: ${err instanceof Error ? err.message : String(err)}`;
    }
  }
}

export const dotRepl = new PersistentDotRepl();
