# Solana Long Tail Radar

Where is the Solana long tail moving? A live analytics dashboard that surfaces
small-cap Solana tokens with unusual volume for their size, trending on-chain
pools, and a live Solana devnet panel — plus a virtual paper-trading simulator
priced from live market data.

Built for the **Long Tail, a CoinGecko API Hackathon on Solana** (Superteam Earn),
track **Analytics, Data & Media with CoinGecko Data**, Dec 1–15, 2026.

**Live app:** https://phee24.github.io/solana-longtail-radar/
**Demo video:** file ready — `longtail-radar-demo.mp4` (78 seconds, audit passed, see `VIDEO-AUDIT.md` in the hackathon workspace). YouTube link to be added here after upload.

![Radar screenshot](screenshot-radar.png)
![Chart and devnet screenshot](screenshot-chart.png)

## What it does

- **SOL ticker + stats** — live SOL price, 24h change, market cap and volume.
- **Long Tail Radar** — Solana-ecosystem tokens ranked 51–250 by market cap,
  scored by Tail Score = (24h volume / market cap) × (1 + |24h change|).
  The insight: the head is the top 50; the action is often in the tail.
  Click any row to chart that token.
- **7-day price chart** — hand-drawn canvas chart for SOL or any radar token.
- **Trending pools on Solana** — live on-chain pool data (price, 24h change,
  volume, transactions, FDV, reserve) from the CoinGecko Onchain API.
  *(Removed 5 Dec 2026: the Onchain API returns HTTP 401 for browser-origin
  requests without a key, so the section could never load for real visitors.
  Replaced by the Solana mainnet panel below.)*
- **Solana mainnet — live on-chain** — current slot, epoch, average TPS and
  circulating supply, read straight from Solana mainnet RPC.
- **Trending searches** — what the market is looking up right now.
- **Solana devnet panel** — live slot, epoch, average TPS and the balance of
  the project's fresh devnet wallet, read from Solana devnet RPC.
- **Paper trading simulator** — virtual $1,000, buy/sell the charted token at
  live CoinGecko prices, PnL tracked in your browser only. No real funds.

## How CoinGecko API is used

CoinGecko API v3 (Demo plan, **no API key required**) is the core data source;
every number on the page comes from it except the devnet panel (Solana RPC):

| Endpoint | Used for |
|---|---|
| `GET /simple/price` (ids=solana) | SOL price, 24h change, market cap, 24h volume |
| `GET /coins/markets` (category=solana-ecosystem, per_page=250) | Radar table + Tail Score + token prices for paper trading |
| `GET /coins/{id}/market_chart` (7 days) | Price chart |
| `GET /search/trending` | Trending searches strip |

Note: the CoinGecko **Onchain API** (`/onchain/...`, e.g. `trending_pools`)
returns HTTP 200 to keyless server-side calls but HTTP 401 to browser-origin
requests (it sees the `Origin` header and requires an API key). A static
client-side page therefore cannot use it without leaking a key, so this
project deliberately does not call any `/onchain` endpoint. On-chain Solana
data comes from Solana RPC instead (see below).

Responses are cached for 60 seconds in the browser to respect the Demo plan
rate limit (30 calls/minute). Data is attributed to CoinGecko wherever it is
shown, in the page footer and in the section labels.

## How Solana is used

1. **On-chain data:** live Solana mainnet data (slot, epoch, TPS) read from
   the free public RPC `solana-rpc.publicnode.com`, plus devnet data (slot,
   epoch, TPS, wallet balance) from devnet RPC — real on-chain Solana data,
   no key needed. Note: the official `api.mainnet-beta.solana.com` answers
   browser-origin requests with HTTP 403 "Access forbidden" (verified: the
   `Origin` header triggers it), so a static client-side page cannot use it;
   PublicNode is the fallback that allows browser calls. Circulating/total
   supply comes from CoinGecko (`/coins/solana`), because PublicNode's
   `getSupply` requires a personal token.
2. **Devnet RPC:** the devnet panel reads live slot, epoch, recent performance
   samples (TPS) and a wallet balance from `https://api.devnet.solana.com`
   via plain JSON-RPC.
3. **Fresh devnet wallet:** a new keypair was created for this project only
   (`HteiuJdZm7D5zzxZnGALxTLXqL2nnNbPBZaRxkd3FjzG`); only the public address
   is shown. Devnet SOL has no value. Note: the public RPC faucet was closed
   and the web faucet requires a GitHub login, so the wallet currently holds
   0 SOL — the balance is still read live.
4. **Paper trading:** simulated buys/sells priced from live CoinGecko data
   (paper trading is explicitly allowed by the hackathon rules).

## Setup

No build step, no dependencies, no API key.

```bash
git clone https://github.com/phee24/solana-longtail-radar.git
cd solana-longtail-radar
python3 -m http.server 8000
# open http://localhost:8000
```

Or open `index.html` directly in a browser (internet access required for the
live APIs). Deploy anywhere static: this repo is served by GitHub Pages.

## Configuration

Copy `.env.example` to `.env` if you want to run a local variant with your own
CoinGecko API key behind a proxy. The live page does not use or need a key:
embedding a key in client-side code would leak it, so the Demo plan (no key)
is used intentionally. Never commit a real key.

## Tech

Vanilla HTML/CSS/JS, zero third-party libraries. The chart is drawn by hand on
`<canvas>`; Solana is queried with raw JSON-RPC `fetch` calls (no SDK needed
for read-only calls).

## License

MIT. Market data © CoinGecko.
