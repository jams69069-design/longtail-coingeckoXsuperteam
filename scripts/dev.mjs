import { spawn } from 'node:child_process'

// Local dev: the Rust API in compose (127.0.0.1:8787) and the Vite dev server (5173, proxies /api).
// Only the `api` service is touched; the recorder, oracle and ts keep running.
const children = [
  spawn('docker', ['compose', 'up', '-d', '--build', 'api'], { stdio: 'inherit' }),
  spawn('npm', ['run', 'dev', '--prefix', 'web'], { stdio: 'inherit', detached: true }),
]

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

children[1].on('exit', (code) => stop(code ?? 1))

process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
