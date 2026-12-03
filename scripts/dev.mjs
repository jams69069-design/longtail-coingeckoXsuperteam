import { spawn } from 'node:child_process'

const children = ['api', 'web'].map((prefix) =>
  spawn('npm', ['run', 'dev', '--prefix', prefix], { stdio: 'inherit', detached: true }),
)

let stopping = false

function stop(code) {
  if (stopping) return
  stopping = true
  for (const child of children) {
    if (!child.pid) continue
    try {
      process.kill(-child.pid, 'SIGTERM')
    } catch {
      child.kill('SIGTERM')
    }
  }
  setTimeout(() => process.exit(code ?? 0), 300)
}

for (const child of children) {
  child.on('exit', (code) => stop(code ?? 1))
}

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
