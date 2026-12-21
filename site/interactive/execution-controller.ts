export interface ExecutionPacing {
  /** Forget host time spent paused, restoring hardware, or using another speed. */
  restart(): void;
  beginBatch(): void;
  canStep(): boolean;
}

interface ExecutionOptions<Record> {
  readonly step: () => Record;
  readonly canStep: () => boolean;
  /** Automatic runs check this at each boundary; manual Step remains available. */
  readonly pauseBeforeStep?: () => boolean;
  readonly onChange: () => void;
  /** Schedule one callback, returning a function that cancels it. */
  readonly schedule: (callback: () => void, delayMs: number) => () => void;
  /** Let the next timer run during this batch to keep up with continuous audio. */
  readonly scheduleAhead?: boolean;
  readonly batchSize?: number;
  /** Optional host-time bound as well as the instruction limit. */
  readonly batchTimeMs?: number;
  readonly now?: () => number;
}

/** Yield between bounded batches; manual Step always executes just one instruction. */
export function createExecutionController<Record>({ step, canStep, pauseBeforeStep, onChange, schedule,
  batchSize = 1, batchTimeMs, scheduleAhead = false, now = () => performance.now(),
}: ExecutionOptions<Record>) {
  if (!Number.isSafeInteger(batchSize) || batchSize < 1 || batchSize > 10_000) throw new RangeError("Instruction batch size must be in 1..10000.");
  if (batchTimeMs !== undefined && (!Number.isFinite(batchTimeMs) || batchTimeMs <= 0)) throw new RangeError("The batch time limit must be positive.");
  let running = false;
  let delayMs = 1000;
  let error: string | undefined;
  let cancel = () => {};
  let generation = 0;
  const records: Record[] = [];
  let steps = 0;
  let pacing: ExecutionPacing | undefined;

  function cancelPending(): void {
    generation++;
    cancel();
    cancel = () => {};
  }

  function advance(): void {
    try {
      records.push(step());
      steps++;
      if (records.length > 12) records.shift();
    }
    catch (cause) {
      // A failed step may have partial effects. Keep them visible and do not retry it.
      error = cause instanceof Error ? cause.message : String(cause);
    }
  }

  function queue(): void {
    const token = generation;
    cancel = schedule(() => {
      // Cancellation also rejects callbacks already queued by the host before STOP.
      if (!running || token !== generation) return;
      cancel = () => {};
      if (scheduleAhead) queue();
      pacing?.beginBatch();
      const deadline = batchTimeMs === undefined ? undefined : now() + batchTimeMs;
      for (let count = 0; count < batchSize && running && error === undefined && canStep(); count++) {
        if (pauseBeforeStep?.()) { running = false; break; }
        if (pacing && !pacing.canStep()) break;
        if (deadline !== undefined && now() >= deadline) break;
        advance();
      }
      if (error !== undefined || !canStep()) running = false;
      if (!running && scheduleAhead) cancelPending();
      onChange();
      if (running && !scheduleAhead) queue();
    }, delayMs);
  }

  return {
    get running() { return running; },
    get error() { return error; },
    get records(): readonly Record[] { return records; },
    get steps() { return steps; },
    run(): void {
      if (running || error !== undefined || !canStep()) return;
      running = true;
      pacing?.restart();
      queue();
      onChange();
    },
    stop(): void {
      cancelPending();
      running = false;
      onChange();
    },
    step(): void {
      if (running || error !== undefined || !canStep()) return;
      advance();
      onChange();
    },
    setDelay(value: number): void {
      if (!Number.isSafeInteger(value) || value <= 0) throw new RangeError("The instruction delay must be a positive integer.");
      delayMs = value;
      cancelPending();
      pacing?.restart();
      if (running) queue();
    },
    setPacing(value: ExecutionPacing | undefined): void {
      cancelPending();
      pacing = value;
      pacing?.restart();
      if (running) queue();
    },
    reset(): void {
      cancelPending();
      running = false;
      error = undefined;
      records.length = 0;
      steps = 0;
      // The caller replaces its machine, then refreshes the view.
    },
  };
}
