import dotenv from 'dotenv';

// Base env — main / production values (.env).
dotenv.config();

// Local dev overrides — .env.local is layered on top and wins where keys overlap.
// It is gitignored and only exists in local checkouts; on the server each deploy
// folder has its own .env, so this call is a harmless no-op there.
dotenv.config({ path: '.env.local', override: true });

// Dev-mode (NODE_ENV !== 'production'). Prod me kuch nahi hota — wahan env mandatory.
if (process.env.NODE_ENV !== 'production') {
  // 1) DEV_* keys ko base key par overlay karo (e.g. DEV_MONGO_URL -> MONGO_URL).
  for (const key of Object.keys(process.env)) {
    if (!key.startsWith('DEV_')) continue;
    const baseKey = key.slice(4);
    const val = process.env[key];
    if (baseKey && val !== undefined) process.env[baseKey] = val;
  }

  // 2) No credentials live in source. A dev checkout takes them from its own
  //    .env / .env.local (or DEV_* keys). Missing ones are named at start-up.
  const required = ['MONGO_URL', 'JWT_SECRET'];
  const missing = required.filter((k) => !process.env[k]);
  if (missing.length) {
    console.warn(`[env] Missing ${missing.join(', ')} — add them to .env.local.`);
  }
}
