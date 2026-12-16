// Browser storage. The keys are the first website's, so homes and settings saved there carry over.

export const KEYS = {
  household: "bijli.household",
  setupDone: "bijli.setupDone",
  settings: "bijli.settings",
  theme: "bijli.theme",
  client: "bijli.client",
  lastBill: "bijli.lastBill",
  admin: "bijli.admin", // sessionStorage
  done: (day: string) => `bijli.done.${day}`,
} as const;

export function load<T>(key: string, fallback: T): T {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or blocked: the app still works for this visit
  }
}

export function randomId(): string {
  const c: Crypto | undefined = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c) c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** A random id this browser keeps; the server files saved homes under it. */
export function clientId(): string {
  let id: string | null = null;
  try {
    id = localStorage.getItem(KEYS.client);
    if (!id) {
      id = randomId();
      localStorage.setItem(KEYS.client, id);
    }
  } catch {
    id = id ?? randomId();
  }
  return id;
}

export function downloadJson(name: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** The file name the first website used for a downloaded home. */
export function homeFileName(name: string): string {
  return `${name.replace(/[^\w-]+/g, "_")}.json`;
}
