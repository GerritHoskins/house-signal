import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

/** One accepted advisory. It stops applying when the installed version changes or the review date passes. */
export interface Exemption { url: string; package: string; version: string; reviewBy: string; reason: string }

export const exemptions: Exemption[] = [{
  url: 'https://github.com/advisories/GHSA-rwwr-mcmf-whxp',
  package: 'plist',
  version: '3.1.1',
  reviewBy: '2027-01-31',
  reason: 'The flaw is in the binary parser, which plist 3.1.1 does not contain. Expo build tooling only; Expo 58.1.4 still depends on it.',
}];

interface Advisory { url: string; title: string; severity: string }
interface Vulnerability { via: (string | Advisory)[]; nodes: string[] }
export interface AuditReport { vulnerabilities?: Record<string, Vulnerability>; error?: { summary?: string } }
export interface Lockfile { packages: Record<string, { version?: string }> }

const tolerated = new Set(['info', 'low', 'moderate']);

/** Every advisory above moderate that no exemption covers, one line each. `today` is YYYY-MM-DD. */
export function blockingAdvisories(report: AuditReport, lockfile: Lockfile, allowed: Exemption[], today: string): string[] {
  // A registry failure also prints JSON; it must not read as "no findings".
  if (!report.vulnerabilities) throw new Error(`npm audit returned no result. ${report.error?.summary ?? ''}`.trim());
  const blocking: string[] = [];
  for (const [name, { via, nodes }] of Object.entries(report.vulnerabilities)) {
    const versions = nodes.map(node => lockfile.packages[node]?.version ?? 'unknown');
    for (const advisory of via) {
      // A plain name points at another entry, which carries the advisory itself.
      if (typeof advisory === 'string' || tolerated.has(advisory.severity)) continue;
      const found = `${advisory.severity} ${name}@${[...new Set(versions)].join(', ')}: ${advisory.title} (${advisory.url})`;
      const exemption = allowed.find(item => item.url === advisory.url && item.package === name);
      if (!exemption) blocking.push(found);
      else if (!versions.length || versions.some(version => version !== exemption.version)) blocking.push(`${found}. The exemption covers ${exemption.version} only.`);
      else if (today > exemption.reviewBy) blocking.push(`${found}. The exemption was due for review by ${exemption.reviewBy}.`);
    }
  }
  return blocking;
}

if (process.argv[1]?.endsWith('check-advisories.ts')) {
  // npm exits with 1 when it finds anything, so the report decides, not the exit code.
  const { stdout } = spawnSync('npm audit --json', { shell: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const blocking = blockingAdvisories(JSON.parse(stdout), JSON.parse(readFileSync('package-lock.json', 'utf8')), exemptions, new Date().toISOString().slice(0, 10));
  for (const item of exemptions) console.log(`Exempt until ${item.reviewBy}: ${item.package}@${item.version} ${item.url}. ${item.reason}`);
  if (blocking.length) {
    console.error(`Blocking advisories:\n${blocking.join('\n')}`);
    process.exitCode = 1;
  } else console.log('No other high or critical advisories.');
}
