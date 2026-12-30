/** Per-upstream circuit breaker. Half-open allows one probe. */
export class CircuitBreaker {
  private failures = 0
  private openUntil = 0
  private probing = false
  private readonly threshold: number
  private readonly recoveryMs: number
  constructor(threshold = 5, recoveryMs = 60000) { this.threshold = threshold; this.recoveryMs = recoveryMs }
  allow(now = Date.now()): boolean {
    if (this.openUntil === 0) return true
    if (now < this.openUntil || this.probing) return false
    this.probing = true
    return true
  }
  success(): void { this.failures = 0; this.openUntil = 0; this.probing = false }
  failure(now = Date.now()): void {
    this.failures += 1
    if (this.probing || this.failures >= this.threshold) this.openUntil = now + this.recoveryMs
    this.probing = false
  }
}
