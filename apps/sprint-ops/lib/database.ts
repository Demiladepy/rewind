/**
 * The journal database. `REWIND_DATABASE_URL` wins; otherwise `DATABASE_URL`, which Neon's
 * `neon deploy` / `neon env pull` and the Vercel Neon integration set (the pooled connection).
 * Read at build time (eve validates the extension config) and again at runtime.
 */
export const DATABASE_URL = process.env.REWIND_DATABASE_URL || process.env.DATABASE_URL;
