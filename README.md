# 24/7 Macro

**Wall Street closes. Solana doesn't.**

**[Open the live demo](#)** · [Off-Hours Gap Monitor](#) · [Treasury Risk Score](#) · [Latest weekend bulletin](#) · [Demo video (3 min)](#)

<!-- Hero images: one weekend gap card and one treasury risk card, each linking to its provenance file in data/. -->

24/7 Macro tracks two places where traditional finance and Solana meet. The first is **tokenized stocks, ETFs and commodities**, which keep trading on Solana after the NYSE closes. The second is **public companies holding BTC, ETH or SOL** on their balance sheets. For each tokenized asset it shows how far the Solana price has moved since the last market close, and whether that move held when Wall Street reopened. For each company it shows how far its coin can fall before the holding is worth less than the company paid for it.

Built for **Long Tail: a CoinGecko API Hackathon on Solana** (Superteam Earn, 1–15 December 2026), track **Analytics, Data & Media**.

### Try one weekend

> _To be filled with a real recorded weekend before submission. No sample numbers are shown until they come from a saved CoinGecko response._
>
> On **[date]**, the NYSE closed at 16:00 ET and **[asset]** kept trading on Solana. By Sunday night its tokenized price was **[x]%** away from Friday's close, off-hours liquidity had dropped **[y]%**, and the issuers disagreed by up to **[z]%**. On Monday at 09:30 ET the stock opened **[w]%** from the price Solana implied. [Replay the weekend](#) · [Download the evidence CSV](#) · [Check the anchoring transaction](#)

## What you can do with it

### Off-Hours Gap Monitor
Pick any tokenized stock, ETF or commodity with liquidity on Solana and see:

- **Gap vs last close:** the current Solana price compared with the asset's price at the last NYSE regular-session close.
- **Issuer parity:** when several issuers tokenize the same asset, how far each token's price is from the group median.
- **Off-hours liquidity:** pool liquidity and trade count on Solana during weekends and after-hours, compared with market hours.
- **Monday check:** whether the weekend move predicted Monday's open. It's logged every week, per asset, so the track record of Solana's weekend prices builds up in public.

### Treasury Risk Score
Pick any company or government with a crypto treasury on CoinGecko and see:

- **Cushion:** how far BTC, ETH or SOL can fall before the holding goes below its average purchase price.
- **Cushion in standard deviations:** that distance divided by the coin's recent volatility, so the same 30% cushion counts for more on BTC than on a more volatile coin.
- **Context:** how much of the company's value is crypto, its mNAV (market cap divided by the value of its crypto) and whether it has been buying or selling over the last 30 days.
- **A 0–100 score** that lists the factors driving it, with every component visible.

### Bulletins and cards
- **Automatic bulletins** at the NYSE open (09:30 ET), the NYSE close (16:00 ET) and every weekend: biggest gaps, parity breaks, liquidity drops and treasury risk changes.
- **Cards per asset and per company**, sized for X and LinkedIn, plus alerts when a gap or parity break crosses a threshold.
- **Copy, PNG and CSV exports.** The CSV includes every price observation, the capture time and the exact API URL used.

## Reproduce the numbers

**Session close:** the tokenized asset's price at the last NYSE regular-session close (16:00 ET), using the NYSE calendar with holidays and early closes.

```
gap          = 100 × (price_now − session_close) / session_close
parity_break = 100 × (price_issuer − median_price_all_issuers) / median_price_all_issuers
liquidity    = off-hours (liquidity, trade count) / same metrics during the last regular session
monday_check = 100 × (monday_open − weekend_implied) / weekend_implied
```

`weekend_implied` is the last Solana price recorded before the anchoring transaction (see [How Solana is used](#how-solana-is-used)). Assets without enough off-hours trades are marked **"not enough data"** instead of getting a number.

**Treasury Risk Score**

```
cushion       = 1 − average_entry_price / current_price
sigma_cushion = cushion / (30-day realized volatility × √horizon)
exposure      = crypto holdings value / company value
mnav          = m_nav as reported by CoinGecko
flow          = 30-day change in holdings

score (0–100, higher = more fragile) = weighted mix of sigma_cushion, exposure, mnav and flow
```

The weights live in `lib/treasury` and are shown on every card. The score is a heuristic for comparing companies; it is not financial advice.

Every number in the app links to the CoinGecko call that produced it. Saved responses for the recorded weekends are kept in `data/`, so the replays work offline and can be rechecked against the live API.

## How CoinGecko data is used

CoinGecko is the only market data source. All calls run server-side with caching, and the key never reaches the browser.

| Endpoint | Used for |
|---|---|
| `GET /rwas/list`, `GET /rwas/markets` | List of tokenized stocks, ETFs and commodities |
| `GET /rwas/{id}` | All issuers' tokens for the same asset (parity) |
| `GET /rwas/{id}/market_chart` | Price history split by NYSE session (session close, weekend drift) |
| `GET /rwas/{id}/tickers` | Markets and venues per issuer |
| `GET /rwas/issuers/list`, `GET /rwas/issuers/{id}` | Issuer metadata |
| `GET /onchain/networks/solana/tokens/{address}/pools` | Solana pools for each tokenized asset |
| `GET /onchain/networks/solana/tokens/{address}/trades` * | Off-hours trade activity |
| `GET /onchain/networks/solana/tokens/{address}/ohlcv/{timeframe}` * | Hourly onchain prices for the gap and the Monday check |
| `GET /onchain/networks/solana/tokens/{address}/holders_chart` * | Holder growth of tokenized assets |
| `GET /{entity}/public_treasury/{coin_id}` | Companies and governments holding BTC, ETH or SOL |
| `GET /entities/list`, `GET /public_treasury/{entity_id}` | Holdings, average entry price, unrealized PnL, mNAV and holding changes |
| `GET /public_treasury/{entity_id}/{coin_id}/holding_chart` | Holdings over time |
| `GET /public_treasury/{entity_id}/transaction_history` | Buy and sell history for the company timeline |
| `GET /coins/{id}/market_chart` | BTC, ETH and SOL prices and realized volatility |
| `GET /coins/categories` | Market-cap share of tokenized assets |
| `GET /insights` * | Context in the bulletins |

\* Analyst plan or higher (covered by the hackathon key).

Data is attributed wherever it's shown, following the [CoinGecko attribution guide](https://brand.coingecko.com/resources/attribution-guide).

## How Solana is used

- **Onchain data:** tokenized assets are tracked through their Solana pools, trades, holders and hourly candles. The off-hours monitor only exists because Solana trades 24/7.
- **Timestamped bulletins:** the SHA-256 hash of each weekend bulletin is written to Solana with the Memo program **before Monday's open**. Anyone can check that the weekend-implied prices were published before the market reopened, which is what makes the Monday track record trustworthy.
- **Wallet view:** connect a Solana wallet to see the gap and parity of the tokenized assets you hold. It's read-only: nothing gets signed.
- **Blinks:** asset and company cards can be shared as Solana Actions.

## Run it locally

Requires Node.js 20+ and a CoinGecko API key (the hackathon Analyst key works).

```bash
git clone https://github.com/jfiora/longtail-coingeckoXsuperteam.git
cd longtail-coingeckoXsuperteam
npm install
cp .env.example .env.local
npm run dev
```

| Variable | Description |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko API key (server-only) |
| `COINGECKO_API_PLAN` | `pro` (Analyst, Lite, Pro) or `demo` |
| `SOLANA_RPC_URL` | Solana RPC for wallet balances and anchoring |
| `NEXT_PUBLIC_SOLANA_CLUSTER` | `devnet` or `mainnet-beta` |
| `CRON_SECRET` | Protects the scheduled bulletin endpoints |

`.env.example` contains placeholders only. Never commit real keys.

## Project status

Started on 1 December 2026, during the hackathon. It's written from scratch: it's not a reskin of the Builder Kit's RWA recipe, and no earlier code is reused.

- [ ] CoinGecko client and NYSE session calendar
- [ ] Off-Hours Gap Monitor: gap, parity and liquidity
- [ ] Treasury Risk Score
- [ ] Bulletins, cards and exports
- [ ] Memo anchoring and Monday check track record
- [ ] Wallet view and Blinks
- [ ] Recorded weekends in `data/`, screenshots and demo video

## Attribution and disclaimer

Data provided by [CoinGecko](https://www.coingecko.com/en/api), including onchain data from [GeckoTerminal](https://www.geckoterminal.com).

For information only. This is not financial advice. Implied prices and risk scores are estimates.
