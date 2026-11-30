/** Export files are deleted after sharing; one can outlive a crash or a killed app. Returns how many were removed. */
export function removeStaleExports(entries: readonly { name: string; delete(): void }[]): number {
  let removed = 0;
  for (const entry of entries) {
    if (!/^house-signal-export-.+\.json$/.test(entry.name)) continue;
    try { entry.delete(); removed++; } catch { /* retried at the next launch */ }
  }
  return removed;
}
