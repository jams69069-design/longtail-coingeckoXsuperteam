import { createServer } from 'node:http'

import { CoinGeckoError } from './coingecko.ts'
import { loadDesk } from './desk.ts'
import { loadEnv } from './env.ts'
import { listSnapshots } from './snapshots.ts'

loadEnv()

const port = Number(process.env.PORT || 8787)

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  response.setHeader('access-control-allow-origin', '*')
  response.setHeader('content-type', 'application/json; charset=utf-8')
  if (url.pathname === '/health') {
    response.end(JSON.stringify({ ok: true }))
    return
  }
  if (url.pathname === '/snapshots') {
    response.end(JSON.stringify({ snapshots: listSnapshots() }))
    return
  }
  if (url.pathname !== '/desk') {
    response.statusCode = 404
    response.end(JSON.stringify({ message: 'No existe esa ruta.' }))
    return
  }
  try {
    const desk = await loadDesk()
    response.end(JSON.stringify(desk))
  } catch (error) {
    const missing = error instanceof Error && error.name === 'MissingKey'
    const status = missing ? 503 : error instanceof CoinGeckoError ? error.status : 502
    response.statusCode = status
    response.end(JSON.stringify({ message: error instanceof Error ? error.message : 'CoinGecko no respondió.' }))
  }
})

server.listen(port, '127.0.0.1', () => {
  console.log(`api http://127.0.0.1:${port}`)
})
