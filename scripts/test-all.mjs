/**
 * Run every package's offline harness in one go.
 * Usage: node scripts/test-all.mjs
 */

import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))

const suites = [
  ['packages/dsh-memory', 'tests/harness.mjs'],
  ['packages/dsh-knowledge', 'tests/harness.mjs'],
  ['packages/dsh-insights', 'tests/harness.mjs'],
  ['packages/dsh-insights', 'tests/trend.mjs'],
  ['packages/dsh-settings-pages', 'tests/pages.mjs'],
  ['packages/dsh-mcp-hub', 'tests/harness.mjs'],
  ['packages/dsh-queue', 'tests/harness.mjs'],
  ['packages/dsh-retry-settings', 'tests/harness.mjs'],
  ['packages/dsh-file-vault', 'tests/harness.mjs'],
  ['packages/dsh-workspace-guard', 'tests/harness.mjs'],
  ['packages/dsh-artifacts', 'tests/harness.mjs'],
]

let failed = 0
for (const [directory, script] of suites) {
  const cwd = path.join(root, directory)
  process.stdout.write(`${directory} :: ${script} … `)
  const result = spawnSync(process.execPath, [script], { cwd, encoding: 'utf8' })
  if (result.status === 0) {
    console.log('ok')
    continue
  }
  failed += 1
  console.log('FAILED')
  process.stdout.write(`${result.stdout ?? ''}${result.stderr ?? ''}`)
}

if (failed > 0) {
  console.error(`\n${failed} suite(s) failed`)
  process.exit(1)
}
console.log('\nall suites passed')
