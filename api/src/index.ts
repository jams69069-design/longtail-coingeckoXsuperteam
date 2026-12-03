import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'

import { loadCommunity } from './community.ts'
import { loadNews } from './news.ts'
import { loadTape, type Timeframe } from './tape.ts'
import { readBook } from './book.ts'
import { CoinGeckoError } from './coingecko.ts'
import { loadDesk } from './desk.ts'
import { loadEnv } from './env.ts'
import { readLedger } from './open.ts'
import { PoolShapeError } from './onchain.ts'
import { loadCatalog } from './catalog.ts'
import { cryptoFile, distDir, memoFile, readJson, signedFriday, weekendFile } from './paths.ts'

loadEnv()

const port = Number(process.env.PORT || 8787)

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
}

function send(response: import('node:http').ServerResponse, status: number, body: unknown) {
  response.statusCode = status
  response.setHeader('content-type', 'application/json; charset=utf-8')
  response.end(JSON.stringify(body))
}

function insideDist(file: string) {
  return file === distDir || file.startsWith(`${distDir}${sep}`)
}

function serveDist(urlPath: string, response: import('node:http').ServerResponse) {
  if (!existsSync(distDir)) return false
  const rel = (urlPath === '/' ? 'index.html' : urlPath).replace(/^\/+/, '')
  let file = normalize(join(distDir, rel))
  if (!insideDist(file) || !existsSync(file) || !statSync(file).isFile()) file = join(distDir, 'index.html')
  if (!existsSync(file)) return false
  response.statusCode = 200
  response.setHeader('content-type', types[extname(file)] || 'application/octet-stream')
  createReadStream(file).pipe(response)
  return true
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || '/', 'http://127.0.0.1')
  response.setHeader('access-control-allow-origin', '*')
  if (url.pathname === '/health') {
    send(response, 200, { ok: true })
    return
  }
  if (url.pathname === '/catalog') {
    try {
      send(response, 200, await loadCatalog())
    } catch (error) {
      const missing = error instanceof Error && error.name === 'MissingKey'
      send(response, missing ? 503 : 502, { message: error instanceof Error ? error.message : 'CoinGecko no respondió.' })
    }
    return
  }
  if (url.pathname === '/news') {
    const coin = url.searchParams.get('coin') ?? ''
    try {
      send(response, 200, await loadNews(coin))
    } catch (error) {
      const missing = error instanceof Error && error.name === 'MissingKey'
      send(response, missing ? 503 : 502, { message: error instanceof Error ? error.message : 'CoinGecko no respondió.' })
    }
    return
  }
  if (url.pathname === '/community') {
    const symbol = url.searchParams.get('symbol') ?? ''
    const kind = url.searchParams.get('kind') === 'crypto' ? 'crypto' : 'stock'
    try {
      send(response, 200, await loadCommunity(symbol, kind))
    } catch (error) {
      send(response, 502, { message: error instanceof Error ? error.message : 'The community stream did not respond.' })
    }
    return
  }
  if (url.pathname === '/tape') {
    const tf = url.searchParams.get('tf')
    const pool = url.searchParams.get('pool') ?? ''
    const coin = url.searchParams.get('coin') ?? ''
    const label = url.searchParams.get('label') ?? ''
    if (tf !== '1d' && tf !== '1w' && tf !== '1M') {
      send(response, 400, { message: 'Timeframe is 1d, 1w, or 1M.' })
      return
    }
    if (coin && !/^[a-z0-9-]{1,80}$/.test(coin)) {
      send(response, 400, { message: 'That coin id is not valid.' })
      return
    }
    if (!coin && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool)) {
      send(response, 400, { message: 'No Solana pool on this name.' })
      return
    }
    try {
      send(response, 200, await loadTape({ pool, coin, tf: tf as Timeframe, label }))
    } catch (error) {
      const missing = error instanceof Error && error.name === 'MissingKey'
      send(response, missing ? 503 : 502, { message: error instanceof Error ? error.message : 'CoinGecko no respondió.' })
    }
    return
  }
  if (url.pathname === '/weekend') {
    const friday = signedFriday()
    const weekend = friday ? readJson<Record<string, unknown>>(weekendFile(friday)) : null
    if (!friday || !weekend) {
      send(response, 404, { message: 'Todavía no hay fin de semana guardado.' })
      return
    }
    const memo = readJson(memoFile(friday))
    send(response, 200, { ...weekend, memo, ledger: readLedger(), book: readBook() })
    return
  }
  if (url.pathname === '/crypto') {
    const friday = signedFriday()
    const memo = friday ? readJson<{ signature?: string }>(memoFile(friday)) : null
    const card = friday ? readJson(cryptoFile(friday)) : null
    if (!friday || !memo?.signature) {
      send(response, 404, { message: 'The weekend is not signed.' })
      return
    }
    if (!card) {
      send(response, 404, { message: 'The pool line is not on this card yet.' })
      return
    }
    send(response, 200, card)
    return
  }
  if (url.pathname === '/desk') {
    try {
      const ids = [...new Set(url.searchParams.get('ids')?.split(',') ?? [])]
        .map((id) => id.trim())
        .filter((id) => /^[a-z0-9-]{1,80}$/.test(id))
        .slice(0, 16)
      const desk = await loadDesk(ids)
      send(response, 200, { ...desk, ledger: readLedger(), book: readBook() })
    } catch (error) {
      const missing = error instanceof Error && error.name === 'MissingKey'
      const status = missing ? 503 : error instanceof CoinGeckoError ? error.status : error instanceof PoolShapeError ? 502 : 502
      send(response, status, { message: error instanceof Error ? error.message : 'CoinGecko no respondió.' })
    }
    return
  }
  if (serveDist(url.pathname, response)) return
  send(response, 404, { message: 'No existe esa ruta.' })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`api http://127.0.0.1:${port}`)
})
