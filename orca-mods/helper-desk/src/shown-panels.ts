// Which Helper Desk panels are shown now, so the worker reads logs and files and pushes only while someone can
// see the result. Each shown panel holds a lease, renewed by each of its requests (desk.get, desk.pick,
// desk.view, desk.hide with visible: true) and ended by desk.hide with visible: false. A panel that closes
// without saying so lets its lease run out. Pure apart from the clock passed in.

/** A shown panel asks for the desk every 30 s (the panel's REFRESH_MS); its lease outlives two missed refreshes. */
export const LEASE_MS = 75_000

export class ShownPanels {
  private readonly leaseEndMs = new Map<string, number>()

  /** The panel `panelId` is shown at `nowMs`. */
  renew(panelId: string, nowMs: number): void {
    this.leaseEndMs.set(panelId, nowMs + LEASE_MS)
  }

  /** The panel `panelId` was hidden or closed. */
  end(panelId: string): void {
    this.leaseEndMs.delete(panelId)
  }

  /** Whether any panel is shown at `nowMs`; forgets leases that ran out. */
  any(nowMs: number): boolean {
    for (const [panelId, endMs] of this.leaseEndMs) if (endMs <= nowMs) this.leaseEndMs.delete(panelId)
    return this.leaseEndMs.size > 0
  }

  clear(): void {
    this.leaseEndMs.clear()
  }
}
