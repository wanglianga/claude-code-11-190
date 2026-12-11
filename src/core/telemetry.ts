// Telemetry: exact response bodies, stage waits, and the displayed-scene
// identity. The React panel and the automated harness read this same store.

export interface RequestRecord {
  id: number;
  key: string;
  url: string;
  bytes: number;
  startedAt: number;
  finishedAt?: number;
  status: "loading" | "ok" | "error" | "aborted";
  purpose: "manifest" | "first-view" | "impeller" | "sibling" | "other";
  fromCache?: boolean;
}

export interface EventRecord {
  id: number;
  at: number;
  kind: "lap" | "open" | "close" | "revisit" | "switch" | "rapid";
  detail: string;
  bytes: number;
  waitMs: number;
}

export interface StageRecord {
  id: number;
  name: string;
  startedAt: number;
  endedAt?: number;
  model: string;
  step: number;
  bladeCount: number;
  partNames: string[];
  waitedBytes: number;
  fromCache: boolean;
}

export interface Marks {
  bootAt: number;
  navStart?: number;
  firstFrameFromNav?: number;
  firstFrameAt?: number;
  panelAt?: number;
  firstRotateAt?: number;
  firstFullTurnAt?: number;
}

const listeners = new Set<() => void>();
let emitScheduled = false;

function emit() {
  if (emitScheduled) return;
  emitScheduled = true;
  queueMicrotask(() => {
    emitScheduled = false;
    for (const fn of listeners) fn();
  });
}

class Telemetry {
  bootAt = performance.now();
  requests: RequestRecord[] = [];
  stages: StageRecord[] = [];
  events: EventRecord[] = [];
  marks: Marks = { bootAt: performance.now() };
  private nextEvent = 1;
  private nextRequest = 1;
  private nextStage = 1;

  subscribe(fn: () => void): () => void {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  reset() {
    this.requests = [];
    this.stages = [];
    this.events = [];
    this.marks = { bootAt: this.bootAt };
    emit();
  }

  startRequest(key: string, url: string, purpose: RequestRecord["purpose"]): RequestRecord {
    const record: RequestRecord = {
      id: this.nextRequest++, key, url, bytes: 0, startedAt: performance.now(),
      status: "loading", purpose,
    };
    this.requests.push(record);
    emit();
    return record;
  }

  finishRequest(record: RequestRecord, bytes: number) {
    record.bytes = bytes;
    record.finishedAt = performance.now();
    record.status = "ok";
    emit();
    return record;
  }

  failRequest(record: RequestRecord) {
    record.finishedAt = performance.now();
    record.status = "error";
    emit();
  }

  receivedBytes(): number {
    return this.requests.reduce((sum, r) => (r.status === "ok" ? sum + r.bytes : sum), 0);
  }

  /** Bytes whose body finished before `until` (for first-lap accounting). */
  receivedBytesBefore(until: number | undefined): number {
    if (until === undefined) return this.receivedBytes();
    return this.requests.reduce(
      (sum, r) => (r.status === "ok" && (r.finishedAt ?? Infinity) <= until ? sum + r.bytes : sum), 0);
  }

  bytesForSuffix(suffix: string): number {
    return this.requests.reduce(
      (sum, r) => (r.status === "ok" && r.key.endsWith(suffix) ? sum + r.bytes : sum), 0);
  }

  loading(): RequestRecord[] {
    return this.requests.filter((r) => r.status === "loading");
  }

  /** Record the identity of a frame the visitor can actually see. */
  logEvent(kind: EventRecord["kind"], detail: string, bytes = 0, waitMs = 0) {
    this.events.push({ id: this.nextEvent++, at: performance.now(), kind, detail, bytes, waitMs });
    if (this.events.length > 200) this.events.shift();
    emit();
  }

  recordStage(name: string, identity: { model: string; step: number; bladeCount: number; partNames: string[] },
    waitedBytes: number, fromCache: boolean, since?: number): StageRecord {
    const stage: StageRecord = {
      id: this.nextStage++, name, startedAt: since ?? performance.now(),
      endedAt: performance.now(),
      model: identity.model, step: identity.step, bladeCount: identity.bladeCount,
      partNames: identity.partNames, waitedBytes, fromCache,
    };
    this.stages.push(stage);
    if (identity.partNames.length) emit();
    return stage;
  }

  markFirstFrame() {
    if (this.marks.firstFrameAt === undefined) {
      // Navigation-relative: the kiosk's requirement is about the visitor's
      // wait from page open, not from React mount.
      const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      const t = performance.now();
      this.marks.firstFrameAt = t;
      this.marks.navStart = nav?.startTime ?? 0;
      this.marks.firstFrameFromNav = t;
      emit();
    }
  }

  markFirstRotate() {
    if (this.marks.firstRotateAt === undefined) {
      this.marks.firstRotateAt = performance.now();
      emit();
    }
  }

  markFirstFullTurn() {
    if (this.marks.firstFullTurnAt === undefined) {
      this.marks.firstFullTurnAt = performance.now();
      emit();
    }
  }

  snapshot() {
    return {
      bootAt: this.bootAt,
      receivedBytes: this.receivedBytes(),
      requests: this.requests.map((r) => ({ ...r })),
      stages: this.stages.map((s) => ({ ...s })),
      events: this.events.map((e) => ({ ...e })),
      marks: { ...this.marks },
      impellerBytes: this.bytesForSuffix(":detail"),
      firstLapBytes: this.receivedBytesBefore(this.marks.firstFullTurnAt),
      siblingHomeBytes: this.requests
        .filter((r) => r.purpose === "sibling" && r.status === "ok")
        .reduce((sum, r) => sum + r.bytes, 0),
    };
  }
}

export const telemetry = new Telemetry();
