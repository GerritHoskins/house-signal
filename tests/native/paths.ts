/** Expo SQLite supplies filesystem paths; Expo FileSystem requires a file URI. */
export function testDatabaseUri(directory: string, name: string): string {
  if (!directory.startsWith('/') || directory.includes('\u0000') || directory.split('/').some(part => part === '.' || part === '..') ||
      !/^hs-native-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.sqlite(?:-journal|-wal|-shm)?$/.test(name)) {
    throw new Error('Test database path was refused.');
  }
  return `file://${directory.replace(/\/+$/, '').split('/').map(encodeURIComponent).join('/')}/${name}`;
}
