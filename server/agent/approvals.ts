import crypto from "node:crypto";
import { eventBus } from "../events.js";

export interface PendingApproval {
  id: string;
  action: string;
  detail: string;
  createdAt: number;
}

interface InternalApproval extends PendingApproval {
  resolve: (approved: boolean) => void;
  timer: NodeJS.Timeout;
}

const pendingMap = new Map<string, InternalApproval>();

export function listPendingApprovals(): PendingApproval[] {
  return [...pendingMap.values()].map(({ id, action, detail, createdAt }) => ({
    id,
    action,
    detail,
    createdAt
  }));
}

export function requestApproval(action: string, detail: string, timeoutMs = 180_000): Promise<boolean> {
  const id = `apr_${crypto.randomUUID().slice(0, 10)}`;
  const createdAt = Date.now();

  eventBus.setPetState("waiting", `Aprovar: ${action}?`);
  eventBus.broadcast({
    type: "approval:requested",
    payload: { id, action, detail, createdAt }
  });

  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      pendingMap.delete(id);
      eventBus.broadcast({ type: "approval:resolved", payload: { id, approved: false, reason: "timeout" } });
      resolve(false);
    }, timeoutMs);

    pendingMap.set(id, { id, action, detail, createdAt, resolve, timer });
  });
}

export function resolveApproval(id: string, approved: boolean): boolean {
  const entry = pendingMap.get(id);
  if (!entry) return false;
  clearTimeout(entry.timer);
  pendingMap.delete(id);
  eventBus.broadcast({ type: "approval:resolved", payload: { id, approved } });
  if (pendingMap.size === 0) {
    eventBus.setPetState(approved ? "running" : "idle", approved ? "Aprovado!" : "Cancelado");
  }
  entry.resolve(approved);
  return true;
}
