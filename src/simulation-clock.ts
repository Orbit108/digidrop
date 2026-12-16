const updateBudgetMs = 8;

export class SimulationClock {
  private lastUpdate: number | undefined;
  private elapsedMs = 0;
  private stepsDue = 0;
  private stepsCompleted = 0;

  constructor(private readonly ticksPerSecond: number) {}

  get hasPendingSteps() { return this.stepsDue > this.stepsCompleted; }
  get interpolation() {
    return Math.max(0, Math.min(1, this.elapsedMs * this.ticksPerSecond / 1000 - this.stepsCompleted));
  }

  resume(now: number) { this.lastUpdate = now; }
  pause() { this.lastUpdate = undefined; }

  advance(now: number, step: () => void) {
    if (this.lastUpdate === undefined) return false;
    this.elapsedMs += now - this.lastUpdate;
    this.lastUpdate = now;
    this.stepsDue = Math.floor(this.elapsedMs * this.ticksPerSecond / 1000);
    if (!this.hasPendingSteps) return false;

    const deadline = performance.now() + updateBudgetMs;
    do {
      step();
      this.stepsCompleted++;
    } while (this.hasPendingSteps && performance.now() < deadline);
    return true;
  }
}
