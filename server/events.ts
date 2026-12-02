import { EventEmitter } from "node:events";

export type PetAnimationState =
  | "idle"
  | "running-right"
  | "running-left"
  | "waving"
  | "jumping"
  | "failed"
  | "waiting"
  | "running"
  | "review";

export interface PetStatusPayload {
  state: PetAnimationState;
  bubble?: string;
  updatedAt: number;
}

export type PetRoutineAction =
  | "drink"
  | "read"
  | "climb"
  | "wardrobe"
  | "yawn"
  | "music"
  | "biceps"
  | "pushup"
  | "watch-movie"
  | "nap";

export interface PetRoutineActionPayload {
  id: string;
  action: PetRoutineAction;
  source?: string;
  requestedAt: number;
}

export interface StudyTimerState {
  running: boolean;
  startedAt: number | null;
  accumulatedMs: number;
}

export interface AgentEvent {
  type:
    | "pet:state"
    | "pet:config"
    | "pet:activity"
    | "pet:study"
    | "pet:assets-synced"
    | "pet:screen"
    | "pet:reminder"
    | "pet:routine-action"
    | "approval:requested"
    | "approval:resolved"
    | "agent:step"
    | "thread:updated"
    | "memories:updated"
    | "guidelines:updated"
    | "chat:stream"
    | "schedule:ran"
    | "reminder:fired"
    | "panel:show"
    | "panel:toggle"
    | "bonsai:status";
  payload: unknown;
}

class DotEventBus extends EventEmitter {
  private currentPet: PetStatusPayload = { state: "idle", updatedAt: Date.now() };
  private studyTimer: StudyTimerState = { running: false, startedAt: null, accumulatedMs: 0 };

  getPetState(): PetStatusPayload {
    return this.currentPet;
  }

  setPetState(state: PetAnimationState, bubble?: string): void {
    this.currentPet = { state, bubble, updatedAt: Date.now() };
    this.broadcast({ type: "pet:state", payload: this.currentPet });
  }

  getStudyTimer(): StudyTimerState {
    return { ...this.studyTimer };
  }

  getStudyElapsedMs(now = Date.now()): number {
    if (this.studyTimer.running && this.studyTimer.startedAt !== null) {
      return this.studyTimer.accumulatedMs + Math.max(0, now - this.studyTimer.startedAt);
    }
    return this.studyTimer.accumulatedMs;
  }

  startStudyTimer(reset = false): StudyTimerState {
    const now = Date.now();
    if (reset) {
      this.studyTimer = { running: true, startedAt: now, accumulatedMs: 0 };
    } else if (!this.studyTimer.running) {
      this.studyTimer = {
        running: true,
        startedAt: now,
        accumulatedMs: this.studyTimer.accumulatedMs
      };
    }
    const snap = this.getStudyTimer();
    this.broadcast({ type: "pet:study", payload: snap });
    return snap;
  }

  pauseStudyTimer(): StudyTimerState {
    if (this.studyTimer.running) {
      this.studyTimer = {
        running: false,
        startedAt: null,
        accumulatedMs: this.getStudyElapsedMs()
      };
    }
    const snap = this.getStudyTimer();
    this.broadcast({ type: "pet:study", payload: snap });
    return snap;
  }

  toggleStudyTimer(): StudyTimerState {
    return this.studyTimer.running ? this.pauseStudyTimer() : this.startStudyTimer(false);
  }

  resetStudyTimer(keepRunning = true): StudyTimerState {
    this.studyTimer = {
      running: keepRunning,
      startedAt: keepRunning ? Date.now() : null,
      accumulatedMs: 0
    };
    const snap = this.getStudyTimer();
    this.broadcast({ type: "pet:study", payload: snap });
    return snap;
  }

  stopStudyTimer(): { totalMs: number; timer: StudyTimerState } {
    const totalMs = this.getStudyElapsedMs();
    this.studyTimer = { running: false, startedAt: null, accumulatedMs: 0 };
    const snap = this.getStudyTimer();
    this.broadcast({ type: "pet:study", payload: snap });
    return { totalMs, timer: snap };
  }

  broadcast(event: AgentEvent): void {
    this.emit("event", event);
  }
}

export const eventBus = new DotEventBus();
