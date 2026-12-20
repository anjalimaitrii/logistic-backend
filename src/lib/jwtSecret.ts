/**
 * The key login tokens are signed and checked with. There is no built-in
 * fallback: with one, a server started without JWT_SECRET would accept tokens
 * anyone can make from the public source. server.ts refuses to start without it.
 */
export function jwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (!secret) throw new Error("JWT_SECRET is not set");
  return secret;
}
