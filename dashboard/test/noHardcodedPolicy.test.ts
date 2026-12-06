import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SRC_DIR = path.resolve(HERE, '../src');

function collectTsxFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectTsxFiles(full));
    } else if (entry.name.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/**
 * Policy numbers from runtime/qnx/tg_policy.h:
 * 1.5 (max_speed_mps), 150 (max_data_age_ms / cap_keepalive_ms), 120 (max_sensor_age_ms),
 * 0.8 (brake_decel_mps2), 0.6 (accel_mps2 / near_stop_m), 0.3 / 0.30 (margin_m),
 * 250 (lease_ms), 1000 (recover_ms), 8.0 (sensor_range_m), 20.0 (corridor_m), 2.5 (caution_distance_m).
 */
const POLICY_LITERALS = [
  '1.5',
  '0.8',
  '0.6',
  '0.3',
  '0.30',
  '2.5',
  '8.0',
  '20.0',
  '150',
  '120',
  '250',
  '1000',
];

function stripAllowedNonPolicyContexts(source: string): string {
  return source
    // Strip comments
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '')
    // Strip CSS color literals and Tailwind numeric spacing/opacity/duration utilities
    .replace(/rgba?\([^)]*\)/g, '')
    .replace(/[a-z-]+-\[?[0-9.]+\]?(?:\/[0-9]+)?/g, '')
    // Strip SVG / JSX styling props (angles, stroke widths, opacity, box sizes)
    .replace(/(?:viewBox|d|points|strokeWidth|data-uri)="[^"]*"/g, '')
    .replace(/(?:opacity|roughness|metalness)=\{[^}]*\}/g, '')
    .replace(/<boxGeometry args=\{[^}]*\} \/>/g, '')
    .replace(/startAngle = \(\d+/g, '')
    // Strip standard UI poll/timer intervals & product name "QNX SDP 8.0"
    .replace(/QNX SDP 8\.0/g, 'QNX SDP')
    .replace(/setInterval\([^)]*,\s*(?:250|1000)\s*\)/g, '')
    .replace(/setTimeout\([^)]*,\s*(?:120|150|250|1000)\s*\)/g, '');
}

describe('No hard-coded policy numbers in UI components', () => {
  it('ensures every component reads policy limits from hello.policy rather than hard-coded literals', () => {
    const files = [
      ...collectTsxFiles(path.join(SRC_DIR, 'components')),
      ...collectTsxFiles(path.join(SRC_DIR, 'routes')),
    ];
    expect(files.length).toBeGreaterThan(5);

    const violations: string[] = [];
    for (const file of files) {
      const cleaned = stripAllowedNonPolicyContexts(fs.readFileSync(file, 'utf8'));
      const lines = cleaned.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        for (const lit of POLICY_LITERALS) {
          const escaped = lit.replace('.', '\\.');
          const re = new RegExp(`(?<![\\w.])${escaped}(?![\\w.])`);
          if (re.test(line)) {
            violations.push(`${path.relative(SRC_DIR, file)}:${i + 1} contains "${lit}": ${line.trim()}`);
          }
        }
      }
    }

    expect(violations).toEqual([]);
  });
});
