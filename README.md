Automated Binance Square publishing bot, tuned to Binance Square's
Community Guidelines (anti-spam): **at most 4 posts/day**, 3.5–4.5h
apart, only 07:00–21:00 UTC (08:00–22:00 Algeria). GitHub Actions
polls every 30 min in that window; `bot/index.mjs` self-gates on the
daily cap, the gap since the last successful post, and active hours.

## Content mix (per day)

- 2× 4H technical analysis of liquid, well-known coins (≥$20M 24h
  volume, stablecoins excluded; majors/large tiers, a trending/meme
  name every 4th analysis), with own chart/card images.
- 1× crypto news from reputable sources only (CoinDesk,
  Cointelegraph, Decrypt, The Block, Bloomberg, Reuters, CNBC,
  Forbes, Binance), source credited, own images only — article
  photos are never republished.
- 1× rotating other: education, poll, market snapshot, top movers.

No external links, no referral codes, no profit promises or direct
trading instructions; analysis carries a not-financial-advice note.
At most 2–3 hashtags/cashtags per post.

## Health

`data/health.json` tracks `lastSuccessfulPost`, `lastFailedAttempt`,
`lastFailureReason`, and `consecutiveFailures`.
`data/history.json` keeps the last 500 successful posts.
