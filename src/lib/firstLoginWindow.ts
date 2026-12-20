/**
 * A client created with a temporary password must set their own at first login.
 * The web login screen does that before it stores any token, so the password
 * change arrives without one. This remembers "client X just logged in with the
 * temporary password, from address Y" for a short time, and allows exactly one
 * token-less password change for that client from that address.
 *
 * Without it, PATCH /api/clients/:id/password let anyone set any client's
 * password. In memory, like the OTP store.
 */
export class FirstLoginWindow {
  private open_ = new Map<string, { ip: string; expiresAt: number }>();

  constructor(private ttlMs: number, private now: () => number = () => Date.now()) {}

  open(clientId: string, ip: string): void {
    this.open_.set(clientId, { ip, expiresAt: this.now() + this.ttlMs });
  }

  /** True once, for the client and address a fresh first login came from. */
  consume(clientId: string, ip: string): boolean {
    const w = this.open_.get(clientId);
    if (!w) return false;
    if (w.expiresAt < this.now()) {
      this.open_.delete(clientId);
      return false;
    }
    if (w.ip !== ip) return false;
    this.open_.delete(clientId);
    return true;
  }
}
