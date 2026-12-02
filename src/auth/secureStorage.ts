export interface SecureDriver {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}
interface Manifest { generation: string; count: number }
interface Journal { action: 'replace' | 'remove'; previous: Manifest | null; next: Manifest | null }
const CHUNK_SIZE = 400;
const MAX_CHUNKS = 128;

function chunksFor(value: string): string[] {
  const chunks: string[] = [];
  let offset = 0;
  do {
    let end = Math.min(offset + CHUNK_SIZE, value.length);
    // Native storage encodes each string separately. Keep a UTF-16 surrogate
    // pair together so neither half becomes a replacement character in UTF-8.
    const before = value.charCodeAt(end - 1);
    const after = value.charCodeAt(end);
    if (before >= 0xd800 && before <= 0xdbff && after >= 0xdc00 && after <= 0xdfff) end--;
    chunks.push(value.slice(offset, end));
    offset = end;
  } while (offset < value.length);
  return chunks;
}

/**
 * Manifest-last writes keep reads atomic; the journal makes interrupted cleanup recoverable.
 * A value is kept in memory once read, until this storage changes it, and saving the value
 * already stored writes nothing: an ordinary launch reads each value once and writes none.
 */
export function createSecureSessionStorage(driver: SecureDriver, randomId: () => string): SecureDriver {
  /** The committed value per key, as last read by this process. */
  const known = new Map<string, string | null>();
  /** Keys this process has seen without a pending journal. */
  const settled = new Set<string>();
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
  const current = async (key: string): Promise<string | null> => {
    if (known.has(key)) return known.get(key)!;
    const m = await manifest(key);
    const parts: string[] = [];
    for (let n = 0; m && n < m.count; n++) {
      const part = await driver.getItem(partKey(key, m, n));
      if (part === null) throw new Error('Saved session is incomplete. Sign out to clear this device.');
      parts.push(part);
    }
    const value = m ? parts.join('') : null;
    known.set(key, value);
    return value;
  };
  /** True only when nothing needs recovery and the stored value is already this one. */
  const unchanged = async (key: string, value: string): Promise<boolean> => {
    try {
      if (!settled.has(key)) {
        if (await driver.getItem(`${base(key)}.journal`) !== null) return false;
        settled.add(key);
      }
      return await current(key) === value;
    } catch {
      // A damaged or unreadable copy is repaired by the full write below.
      return false;
    }
  };
  /** While a change is in flight, or after it fails, nothing is assumed about the stored value. */
  const change = async (key: string, work: () => Promise<void>): Promise<void> => {
    known.delete(key);
    settled.delete(key);
    await work();
    settled.add(key);
  };
  return {
    getItem: key => serial(() => current(key)),
    setItem: (key, value) => serial(async () => {
      if (value.length > CHUNK_SIZE * MAX_CHUNKS) throw new Error('Session is too large for secure storage.');
      const chunks = chunksFor(value);
      const count = chunks.length;
      if (count > MAX_CHUNKS) throw new Error('Session is too large for secure storage.');
      if (await unchanged(key, value)) return;
      await change(key, async () => {
        await recover(key);
        const previous = await manifest(key);
        const next = parseManifest({ generation: randomId(), count });
        if (next.generation === previous?.generation) throw new Error('Secure storage generated a duplicate session identifier.');
        // Persist both generations BEFORE creating chunks, so a process death cannot orphan them.
        await driver.setItem(`${base(key)}.journal`, JSON.stringify({ action: 'replace', previous, next } satisfies Journal));
        try {
          for (let n = 0; n < count; n++) await driver.setItem(partKey(key, next, n), chunks[n]!);
          await driver.setItem(`${base(key)}.manifest`, JSON.stringify(next));
        } catch (error) {
          try { await recover(key); }
          catch (cleanupError) {
            throw new AggregateError([error, cleanupError], 'Secure storage write failed and credential cleanup is pending. Retry signing out when storage is available.');
          }
          throw error;
        }
        await recover(key);
      });
    }),
    removeItem: key => serial(() => change(key, async () => {
      await recover(key);
      const m = await manifest(key);
      if (!m) return;
      await driver.setItem(`${base(key)}.journal`, JSON.stringify({ action: 'remove', previous: m, next: null } satisfies Journal));
      await recover(key);
    })),
  };
}
