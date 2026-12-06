// Before 1.0 the app's keys were musike:*. Copied to musikava:* once, before any module reads them (main.tsx imports
// this first): settings, the server and its session, the offline copy and the downloads' list stay as they were.
try {
  const old: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith("musike:")) old.push(key);
  }
  for (const key of old) {
    const now = `musikava:${key.slice("musike:".length)}`;
    const value = localStorage.getItem(key);
    if (localStorage.getItem(now) === null && value !== null) localStorage.setItem(now, value);
    localStorage.removeItem(key);
  }
} catch {
  // No storage (a locked-down browser): nothing to move.
}

export {};
