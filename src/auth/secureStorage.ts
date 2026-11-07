export interface SecureDriver {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
interface Manifest { generation: string; count: number }
interface Journal { action: 'replace' | 'remove'; previous: Manifest | null; next: Manifest | null }
const CHUNK_SIZE = 400;
const MAX_CHUNKS = 128;

/** Manifest-last writes keep reads atomic; the journal makes interrupted cleanup recoverable. */
export function createSecureSessionStorage(driver: SecureDriver, randomId: () => string): SecureDriver {
  let tail: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const result = tail.then(work, work);
    tail = result.catch(() => undefined);
    return result;
  };
  const base = (key: string) => {
    if (!/^[a-zA-Z0-9._-]+$/.test(key)) throw new Error('Unsupported secure storage key.');
    return `hs.${key}`;
  };
  const damaged = () => new Error('Saved session storage is damaged. Secure cleanup could not be completed.');
  const parseManifest = (parsed: unknown): Manifest => {
    if (!parsed || typeof parsed !== 'object' || !('generation' in parsed) ||
        typeof parsed.generation !== 'string' || !/^[a-zA-Z0-9-]{1,128}$/.test(parsed.generation) ||
        !('count' in parsed) || !Number.isInteger(parsed.count) ||
        (parsed.count as number) < 1 || (parsed.count as number) > MAX_CHUNKS) {
      throw damaged();
    }
    return { generation: parsed.generation, count: parsed.count as number };
  };
  const parseJson = (value: string): unknown => {
    try { return JSON.parse(value); } catch { throw damaged(); }
  };
  const manifest = async (key: string): Promise<Manifest | null> => {
    const value = await driver.getItem(`${base(key)}.manifest`);
    return value === null ? null : parseManifest(parseJson(value));
  };
  const journal = async (key: string): Promise<Journal | null> => {
    const value = await driver.getItem(`${base(key)}.journal`);
    if (value === null) return null;
    const parsed = parseJson(value);
    if (!parsed || typeof parsed !== 'object' || !('action' in parsed) ||
      !['replace', 'remove'].includes(String(parsed.action)) || !('previous' in parsed) || !('next' in parsed))
      throw damaged();
    const previous = parsed.previous === null ? null : parseManifest(parsed.previous);
    const next = parsed.next === null ? null : parseManifest(parsed.next);
    if ((parsed.action === 'replace' && (!next || next.generation === previous?.generation)) ||
      (parsed.action === 'remove' && (!previous || next))) throw damaged();
    return { action: parsed.action as Journal['action'], previous, next };
  };
  const partKey = (key: string, m: Manifest, n: number) => `${base(key)}.${m.generation}.${n}`;
  const removeParts = async (key: string, m: Manifest | null) => {
    if (m) for (let n = 0; n < m.count; n++) await driver.removeItem(partKey(key, m, n));
  };
  const recover = async (key: string): Promise<void> => {
    const pending = await journal(key);
    if (!pending) return;
    const active = await manifest(key);
    if (pending.action === 'remove') {
      // A removal journal remains until its manifest and every credential chunk are gone.
      if (active && (active.generation !== pending.previous!.generation || active.count !== pending.previous!.count))
        throw damaged();
      await driver.removeItem(`${base(key)}.manifest`);
      await removeParts(key, pending.previous);
    } else {
      // A crash can occur on either side of the pointer swap. Never remove the active generation.
      for (const candidate of [pending.previous, pending.next]) {
        if (candidate && candidate.generation !== active?.generation) await removeParts(key, candidate);
        else if (candidate && candidate.count !== active?.count) throw damaged();
      }
    }
    // If any deletion fails, the journal stays available for the next explicit mutation.
    await driver.removeItem(`${base(key)}.journal`);
  };
  return {
    getItem: key => serial(async () => {
      const m = await manifest(key);
      if (!m) return null;
      const parts: string[] = [];
      for (let n = 0; n < m.count; n++) {
        const part = await driver.getItem(partKey(key, m, n));
        if (part === null) throw new Error('Saved session is incomplete. Sign out to clear this device.');
        parts.push(part);
      }
      return parts.join('');
    }),
    setItem: (key, value) => serial(async () => {
      const count = Math.max(1, Math.ceil(value.length / CHUNK_SIZE));
      if (count > MAX_CHUNKS) throw new Error('Session is too large for secure storage.');
      await recover(key);
      const previous = await manifest(key);
      const next = parseManifest({ generation: randomId(), count });
      if (next.generation === previous?.generation) throw new Error('Secure storage generated a duplicate session identifier.');
      // Persist both generations BEFORE creating chunks, so a process death cannot orphan them.
      await driver.setItem(`${base(key)}.journal`, JSON.stringify({ action: 'replace', previous, next } satisfies Journal));
      try {
        for (let n = 0; n < count; n++) await driver.setItem(partKey(key, next, n), value.slice(n * CHUNK_SIZE, (n + 1) * CHUNK_SIZE));
        await driver.setItem(`${base(key)}.manifest`, JSON.stringify(next));
      } catch (error) {
        try { await recover(key); }
        catch (cleanupError) {
          throw new AggregateError([error, cleanupError], 'Secure storage write failed and credential cleanup is pending. Retry signing out when storage is available.');
        }
        throw error;
      }
      await recover(key);
    }),
    removeItem: key => serial(async () => {
      await recover(key);
      const m = await manifest(key);
      if (!m) return;
      await driver.setItem(`${base(key)}.journal`, JSON.stringify({ action: 'remove', previous: m, next: null } satisfies Journal));
      await recover(key);
    }),
  };
}
