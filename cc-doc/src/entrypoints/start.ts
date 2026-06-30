/**
 * Unified startup entry — see self-optimization-plan.md §4 P0-1.
 *
 * Dispatch order:
 *   1. `doctor` argv           -> print plain-text doctor report and exit
 *   2. CLAUDE_CODE_FORCE_RECOVERY_CLI=1 -> src/localRecoveryCli.ts
 *   3. default                 -> src/entrypoints/cli.tsx
 */
const argv = process.argv.slice(2)

if (argv[0] === 'doctor') {
  // Plain-text doctor command (P0-4 + P0-5 + P2-4). Lazy-import so the
  // happy-path startup chain (cli.tsx / localRecoveryCli.ts) is unaffected.
  const { buildDoctorReport } = await import(
    '../commands/doctor/doctorReport.js'
  )
  const report = await buildDoctorReport()
  // Use process.stdout.write so the report is not interleaved with any
  // incidental log lines from a wrapping CLI tool.
  process.stdout.write(report + '\n')
} else if (process.env.CLAUDE_CODE_FORCE_RECOVERY_CLI === '1') {
  await import('../localRecoveryCli.ts')
} else {
  await import('./cli.tsx')
}
