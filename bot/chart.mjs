import fs from "node:fs";
import sharp from "sharp";

const API = "https://data-api.binance.vision";

const WIDTH = 1400;
const HEIGHT = 850;
const ANALYSIS_BASE_HEIGHT = 1075;
const ORDER_BOOK_EXTRA_HEIGHT = 355;

async function getJson(url) {
  const res = await fetch(url, {
    headers: {
      "User-Agent": "binance-square-bot/3.0"
    }
  });

  if (!res.ok) {
    throw new Error(`${res.status} ${res.statusText}`);
  }

  return res.json();
}

async function getKlines(symbol) {
  const data = await getJson(
    `${API}/api/v3/klines?symbol=${symbol}&interval=4h&limit=100`
  );

  return data.map(k => ({
    time: Number(k[0]),
    open: Number(k[1]),
    high: Number(k[2]),
    low: Number(k[3]),
    close: Number(k[4]),
    volume: Number(k[5])
  }));
}

/*
 * Real, public order-book snapshot — the same data anyone sees
 * in the app's own "Order Book" tab, via Binance's public depth
 * endpoint (no auth, no trading access). Returns null on any
 * failure so the caller can simply omit this section rather
 * than ever show placeholder/fake book data.
 */
async function getOrderBook(symbol) {
  try {
    const data = await getJson(
      `${API}/api/v3/depth?symbol=${symbol}&limit=5`
    );

    const bids = data.bids.map(([price, qty]) => ({
      price: Number(price),
      qty: Number(qty)
    }));

    const asks = data.asks.map(([price, qty]) => ({
      price: Number(price),
      qty: Number(qty)
    }));

    if (!bids.length || !asks.length) return null;

    return { bids, asks };
  } catch {
    return null;
  }
}

function sma(values, period) {
  const result = [];

  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      result.push(null);
      continue;
    }

    let sum = 0;

    for (let j = i - period + 1; j <= i; j++) {
      sum += values[j];
    }

    result.push(sum / period);
  }

  return result;
}

function ema(values, period) {
  const result = [];
  const multiplier = 2 / (period + 1);

  let previous = null;

  for (let i = 0; i < values.length; i++) {
    if (i < period - 1) {
      result.push(null);
      continue;
    }

    if (previous === null) {
      let sum = 0;

      for (let j = i - period + 1; j <= i; j++) {
        sum += values[j];
      }

      previous = sum / period;
    } else {
      previous =
        (values[i] - previous) * multiplier +
        previous;
    }

    result.push(previous);
  }

  return result;
}

function formatPrice(value) {
  if (!Number.isFinite(value)) return "$0";

  if (value >= 1000) {
    return `$${value.toLocaleString("en-US", {
      maximumFractionDigits: 2
    })}`;
  }

  if (value >= 1) {
    return `$${value.toFixed(2)}`;
  }

  if (value >= 0.01) {
    return `$${value.toFixed(4)}`;
  }

  return `$${value.toPrecision(5)}`;
}

function escapeXml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function compactNumber(value) {
  if (!Number.isFinite(value)) return "0";

  if (value >= 1e9) return `${(value / 1e9).toFixed(2)}B`;
  if (value >= 1e6) return `${(value / 1e6).toFixed(2)}M`;
  if (value >= 1e3) return `${(value / 1e3).toFixed(2)}K`;

  return value.toFixed(2);
}

function linePath(points) {
  return points
    .filter(p => p)
    .map((p, i) =>
      `${i === 0 ? "M" : "L"} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`
    )
    .join(" ");
}

async function fetchCoinIcon(asset) {
  const symbol = asset.toLowerCase();
  const url = `https://raw.githubusercontent.com/spothq/cryptocurrency-icons/master/128/color/${symbol}.png`;

  try {
    const res = await fetch(url);

    if (!res.ok) return null;

    const buffer = Buffer.from(await res.arrayBuffer());

    return `data:image/png;base64,${buffer.toString("base64")}`;
  } catch {
    return null;
  }
}

function coinBadgeSvg(asset, iconDataUri, cx, cy, r) {
  /*
   * No real icon found for this ticker — draw nothing rather
   * than a lettered placeholder pretending to be the coin's
   * picture. Callers that lay out around this badge (header
   * text position, coin-card title position) are unaffected
   * either way since they use fixed coordinates, not this
   * function's output size.
   */
  if (!iconDataUri) return "";

  return `
    <defs>
      <clipPath id="coinIconClip">
        <circle cx="${cx}" cy="${cy}" r="${r}" />
      </clipPath>
    </defs>
    <image
      href="${iconDataUri}"
      x="${cx - r}"
      y="${cy - r}"
      width="${r * 2}"
      height="${r * 2}"
      clip-path="url(#coinIconClip)"
    />
    <circle
      cx="${cx}"
      cy="${cy}"
      r="${r}"
      fill="none"
      stroke="#F0B90B"
      stroke-width="2"
    />
  `;
}

function createAnalysisSvg(symbol, candles, iconDataUri, orderBook, paletteIndex) {
  // Original editorial card design (2026-12-16): no app-screenshot
  // mimicry, no Buy/Sell buttons, no fake tabs or watermark.
  const THEMES = [
    { bg1: "#0B1220", bg2: "#13233F", accent: "#F0B90B", ema20: "#38BDF8", ema50: "#A78BFA" },
    { bg1: "#101014", bg2: "#241A2E", accent: "#F472B6", ema20: "#22D3EE", ema50: "#FACC15" },
    { bg1: "#071A17", bg2: "#0E2E2A", accent: "#2DD4BF", ema20: "#F0B90B", ema50: "#F472B6" },
    { bg1: "#170F0A", bg2: "#2E1D10", accent: "#FB923C", ema20: "#A3E635", ema50: "#38BDF8" },
    { bg1: "#0D1026", bg2: "#1C2150", accent: "#818CF8", ema20: "#F0B90B", ema50: "#34D399" },
    { bg1: "#160B14", bg2: "#2B1230", accent: "#E879F9", ema20: "#2DD4BF", ema50: "#FB923C" }
  ];
  const seed = paletteIndex || 0;
  const theme = THEMES[seed % THEMES.length];
  // 4 layouts x 6 themes, offset so consecutive posts differ in
  // both shape and colour (owner: images must not look alike).
  const layout = Math.floor(seed / 1) % 4;
  const W = 1400, H = 1050;
  const asset = symbol.replace(/USDT$/, "");
  const view = candles.slice(-[56, 44, 64, 72][layout]);
  const closes = candles.map(c => c.close);
  const ema20All = ema(closes, 20), ema50All = ema(closes, 50);
  const offset = candles.length - view.length;
  const last = view[view.length - 1];
  const day = candles.slice(-6);
  const high24 = Math.max(...day.map(c => c.high));
  const low24 = Math.min(...day.map(c => c.low));
  const change24 = ((last.close - day[0].open) / day[0].open) * 100;
  const up = change24 >= 0;
  const changeColor = up ? "#16C784" : "#EA3943";

  // RSI(14)
  let gains = 0, losses = 0;
  for (let i = closes.length - 14; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    if (d > 0) gains += d; else losses -= d;
  }
  const rsi = losses === 0 ? 100 : 100 - 100 / (1 + gains / losses);

  const recent = candles.slice(-20);
  const support = Math.min(...recent.map(c => c.low));
  const resistance = Math.max(...recent.map(c => c.high));

  const left = 70;
  const right = layout === 2 ? 980 : 1210;
  const top = layout === 3 ? 250 : layout === 1 ? 300 : 330;
  const bottom = layout === 1 ? 720 : layout === 3 ? 820 : 800;
  const highs = view.map(c => c.high), lows = view.map(c => c.low);
  const maxPrice = Math.max(...highs) * 1.01;
  const minPrice = Math.min(...lows) * 0.99;
  const x = i => left + (i / (view.length - 1)) * (right - left);
  const y = p => bottom - ((p - minPrice) / (maxPrice - minPrice)) * (bottom - top);
  const cw = Math.max(7, ((right - left) / view.length) * 0.6);

  let grid = "", candlesSvg = "", volumeSvg = "";
  for (let i = 0; i <= 4; i++) {
    const price = maxPrice - ((maxPrice - minPrice) * i) / 4;
    const yy = y(price);
    grid += `<line x1="${left}" y1="${yy}" x2="${right}" y2="${yy}" stroke="#FFFFFF" stroke-opacity="0.07"/>` +
      (layout === 2 ? "" : `<text x="${right + 18}" y="${yy + 6}" fill="#9AA4B2" font-size="21" font-family="Arial">${escapeXml(formatPrice(price))}</text>`);
  }
  const maxVol = Math.max(...view.map(c => c.volume));
  view.forEach((c, i) => {
    const cx = x(i), bullish = c.close >= c.open;
    const color = bullish ? "#16C784" : "#EA3943";
    const bodyTop = Math.min(y(c.open), y(c.close));
    const bodyH = Math.max(3, Math.abs(y(c.close) - y(c.open)));
    candlesSvg += `<line x1="${cx}" y1="${y(c.high)}" x2="${cx}" y2="${y(c.low)}" stroke="${color}" stroke-width="2.5"/>
      <rect x="${cx - cw / 2}" y="${bodyTop}" width="${cw}" height="${bodyH}" rx="2" fill="${color}"/>`;
    const volBase = layout === 1 ? 815 : 895;
    const vh = (c.volume / maxVol) * 70;
    volumeSvg += `<rect x="${cx - cw / 2}" y="${volBase - vh}" width="${cw}" height="${vh}" rx="2" fill="${color}" opacity="0.5"/>`;
  });
  const emaPath = arr => linePath(arr.slice(offset).map((v, i) => v === null ? null : { x: x(i), y: y(v) }));

  const chip = (cx, cy, w, label, value, color = "#FFFFFF") => `
    <rect x="${cx}" y="${cy}" width="${w}" height="86" rx="18" fill="#FFFFFF" fill-opacity="0.06" stroke="#FFFFFF" stroke-opacity="0.12"/>
    <text x="${cx + 26}" y="${cy + 35}" fill="#9AA4B2" font-size="20" font-family="Arial">${label}</text>
    <text x="${cx + 26}" y="${cy + 70}" fill="${color}" font-size="30" font-weight="bold" font-family="Arial">${value}</text>`;
  const stats = [
    ["24H HIGH", escapeXml(formatPrice(high24)), "#FFFFFF"],
    ["24H LOW", escapeXml(formatPrice(low24)), "#FFFFFF"],
    ["RSI (14)", rsi.toFixed(0), rsi >= 70 ? "#EA3943" : rsi <= 30 ? "#16C784" : "#FFFFFF"],
    ["TREND", last.close >= (ema50All[ema50All.length - 1] || last.close) ? "Above EMA50" : "Below EMA50", theme.accent]
  ];
  const chipsSvg = layout === 3 ? "" :
    layout === 2 ? stats.map((st, i) => chip(1030, 330 + i * 118, 300, ...st)).join("") :
    stats.map((st, i) => chip(70 + i * 325, layout === 1 ? 855 : 205, 300, ...st)).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <defs>
    <clipPath id="plot"><rect x="${left - 10}" y="${top - 10}" width="${right - left + 20}" height="${bottom - top + 20}"/></clipPath>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${theme.bg2}"/><stop offset="1" stop-color="${theme.bg1}"/>
    </linearGradient>
  </defs>
  <rect width="${W}" height="${H}" fill="url(#bg)"/>
  <circle cx="1260" cy="60" r="300" fill="${theme.accent}" opacity="0.10"/>
  <circle cx="80" cy="1010" r="260" fill="${theme.accent}" opacity="0.07"/>
  <rect x="40" y="36" width="${W - 80}" height="${H - 72}" rx="36" fill="#000000" fill-opacity="0.22" stroke="#FFFFFF" stroke-opacity="0.10"/>

  ${coinBadgeSvg(asset, iconDataUri, 128, 118, 46)}
  <text x="196" y="112" fill="#FFFFFF" font-size="54" font-weight="bold" font-family="Arial">${escapeXml(asset)}<tspan fill="#9AA4B2" font-size="34"> / USDT</tspan></text>
  <text x="198" y="156" fill="#9AA4B2" font-size="24" font-family="Arial">4H technical analysis</text>
  <text x="${W - 80}" y="112" text-anchor="end" fill="#FFFFFF" font-size="58" font-weight="bold" font-family="Arial">${escapeXml(formatPrice(last.close))}</text>
  <rect x="${W - 300}" y="130" width="220" height="44" rx="22" fill="${changeColor}" fill-opacity="0.18"/>
  <text x="${W - 190}" y="161" text-anchor="middle" fill="${changeColor}" font-size="26" font-weight="bold" font-family="Arial">${up ? "▲" : "▼"} ${Math.abs(change24).toFixed(2)}% 24H</text>

  ${chipsSvg}

  ${grid}
  <line x1="${left}" y1="${y(resistance)}" x2="${right}" y2="${y(resistance)}" stroke="#EA3943" stroke-width="2" stroke-dasharray="10 8" opacity="0.85"/>
  <text x="${left + 6}" y="${y(resistance) - 12}" fill="#EA3943" font-size="22" font-weight="bold" font-family="Arial">RESISTANCE ${escapeXml(formatPrice(resistance))}</text>
  <line x1="${left}" y1="${y(support)}" x2="${right}" y2="${y(support)}" stroke="#16C784" stroke-width="2" stroke-dasharray="10 8" opacity="0.85"/>
  <text x="${left + 6}" y="${y(support) + 34}" fill="#16C784" font-size="22" font-weight="bold" font-family="Arial">SUPPORT ${escapeXml(formatPrice(support))}</text>
  <g clip-path="url(#plot)">${candlesSvg}
  <path d="${emaPath(ema20All)}" fill="none" stroke="${theme.ema20}" stroke-width="3.5" stroke-linecap="round"/>
  <path d="${emaPath(ema50All)}" fill="none" stroke="${theme.ema50}" stroke-width="3.5" stroke-linecap="round"/></g>
  <circle cx="${x(view.length - 1)}" cy="${y(last.close)}" r="8" fill="${theme.accent}" stroke="#FFFFFF" stroke-width="3"/>
  ${volumeSvg}
  <text x="${left}" y="${layout === 1 ? 840 : 935}" fill="#9AA4B2" font-size="20" font-family="Arial">VOLUME</text>
  <text x="${left + 150}" y="${layout === 1 ? 840 : 935}" fill="${theme.ema20}" font-size="20" font-family="Arial">— EMA20</text>
  <text x="${left + 290}" y="${layout === 1 ? 840 : 935}" fill="${theme.ema50}" font-size="20" font-family="Arial">— EMA50</text>
  <text x="${W - 80}" y="${layout === 1 ? 840 : 935}" text-anchor="end" fill="#9AA4B2" font-size="20" font-family="Arial">Spot market data • 4H candles</text>
  <text x="${W / 2}" y="990" text-anchor="middle" fill="#6B7280" font-size="19" font-family="Arial">For information only — not financial advice. Do your own research.</text>
</svg>`;
}

function createCoinCardSvg(symbol, candles, iconDataUri, variantIndex) {
  const asset = symbol.replace("USDT", "");
  const last = candles.at(-1);

  const last24h = candles.slice(-6);
  const openStart24h = last24h[0].open;

  const high24h = Math.max(...last24h.map(c => c.high));
  const low24h = Math.min(...last24h.map(c => c.low));
  const vol24h = last24h.reduce((s, c) => s + c.volume, 0);

  const change =
    ((last.close - openStart24h) / openStart24h) * 100;

  const changeColor =
    change >= 0 ? "#0ECB81" : "#F6465D";

  const changeText =
    `${change >= 0 ? "+" : ""}${change.toFixed(2)}%`;

  const variant = (variantIndex || 0) % 2;

  if (variant === 1) {
    /*
     * Layout B: wide horizontal card, icon on the left third,
     * stats stacked on the right — a genuinely different shape
     * and arrangement from layout A, not just a recolor.
     */
    const W = 1400;
    const H = 700;

    return `
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${W}"
  height="${H}"
  viewBox="0 0 ${W} ${H}"
>
  <rect width="${W}" height="${H}" fill="#0B0E11" />

  <rect x="0" y="0" width="450" height="${H}" fill="#12161C" />

  <text
    x="225"
    y="70"
    text-anchor="middle"
    fill="#F0F0F0"
    opacity="0.05"
    font-size="60"
    font-family="Arial"
    font-weight="bold"
  >
    BINANCE
  </text>

  ${coinBadgeSvg(asset, iconDataUri, 225, 320, 150)}

  <text
    x="225"
    y="530"
    text-anchor="middle"
    fill="#F0F0F0"
    font-size="40"
    font-family="Arial"
    font-weight="bold"
  >
    ${escapeXml(asset)}
  </text>

  <text
    x="225"
    y="570"
    text-anchor="middle"
    fill="#848E9C"
    font-size="22"
    font-family="Arial"
  >
    /USDT
  </text>

  <text
    x="530"
    y="200"
    fill="${changeColor}"
    font-size="72"
    font-family="Arial"
    font-weight="bold"
  >
    ${escapeXml(formatPrice(last.close))}
  </text>

  <text
    x="530"
    y="255"
    fill="${changeColor}"
    font-size="30"
    font-family="Arial"
    font-weight="bold"
  >
    ${changeText} (24H)
  </text>

  <line x1="530" y1="320" x2="${W - 80}" y2="320" stroke="#1E2329" stroke-width="1" />

  <text x="530" y="380" fill="#848E9C" font-size="20" font-family="Arial">24H High</text>
  <text x="530" y="415" fill="#F0F0F0" font-size="26" font-family="Arial" font-weight="bold">${escapeXml(formatPrice(high24h))}</text>

  <text x="800" y="380" fill="#848E9C" font-size="20" font-family="Arial">24H Low</text>
  <text x="800" y="415" fill="#F0F0F0" font-size="26" font-family="Arial" font-weight="bold">${escapeXml(formatPrice(low24h))}</text>

  <text x="1070" y="380" fill="#848E9C" font-size="20" font-family="Arial">24H Volume</text>
  <text x="1070" y="415" fill="#F0F0F0" font-size="26" font-family="Arial" font-weight="bold">${escapeXml(compactNumber(vol24h))}</text>

  <text
    x="530"
    y="640"
    fill="#5E6673"
    font-size="15"
    font-family="Arial"
  >
    Real Binance Spot market data
  </text>
</svg>
`;
  }

  /*
   * Layout A: centered vertical card (original design).
   */
  const SIZE = 1000;
  const centerX = SIZE / 2;

  return `
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${SIZE}"
  height="${SIZE}"
  viewBox="0 0 ${SIZE} ${SIZE}"
>
  <rect width="${SIZE}" height="${SIZE}" fill="#0B0E11" />

  <text
    x="${centerX}"
    y="180"
    text-anchor="middle"
    fill="#F0F0F0"
    opacity="0.045"
    font-size="130"
    font-family="Arial"
    font-weight="bold"
  >
    BINANCE
  </text>

  ${coinBadgeSvg(asset, iconDataUri, centerX, 340, 130)}

  <text
    x="${centerX}"
    y="560"
    text-anchor="middle"
    fill="#F0F0F0"
    font-size="52"
    font-family="Arial"
    font-weight="bold"
  >
    ${escapeXml(asset)}/USDT
  </text>

  <text
    x="${centerX}"
    y="630"
    text-anchor="middle"
    fill="${changeColor}"
    font-size="64"
    font-family="Arial"
    font-weight="bold"
  >
    ${escapeXml(formatPrice(last.close))}
  </text>

  <text
    x="${centerX}"
    y="680"
    text-anchor="middle"
    fill="${changeColor}"
    font-size="30"
    font-family="Arial"
    font-weight="bold"
  >
    ${changeText} (24H)
  </text>

  <line x1="120" y1="750" x2="${SIZE - 120}" y2="750" stroke="#1E2329" stroke-width="1" />

  <text x="150" y="800" fill="#848E9C" font-size="20" font-family="Arial">24H High</text>
  <text x="150" y="830" fill="#F0F0F0" font-size="22" font-family="Arial" font-weight="bold">${escapeXml(formatPrice(high24h))}</text>

  <text x="${centerX}" y="800" text-anchor="middle" fill="#848E9C" font-size="20" font-family="Arial">24H Low</text>
  <text x="${centerX}" y="830" text-anchor="middle" fill="#F0F0F0" font-size="22" font-family="Arial" font-weight="bold">${escapeXml(formatPrice(low24h))}</text>

  <text x="${SIZE - 150}" y="800" text-anchor="end" fill="#848E9C" font-size="20" font-family="Arial">24H Vol</text>
  <text x="${SIZE - 150}" y="830" text-anchor="end" fill="#F0F0F0" font-size="22" font-family="Arial" font-weight="bold">${escapeXml(compactNumber(vol24h))}</text>

  <text
    x="${centerX}"
    y="920"
    text-anchor="middle"
    fill="#5E6673"
    font-size="15"
    font-family="Arial"
  >
    Real Binance Spot market data
  </text>
</svg>
`;
}



function createEducationSvg(topic) {
  const headerByTopic = {
    rsi: {
      title: "Reading Momentum: RSI Explained",
      accent: "#8B5CF6"
    },
    breakout: {
      title: "Breakout & Retest, Visualized",
      accent: "#F0B90B"
    },
    candlesticks: {
      title: "How to Read a Candlestick",
      accent: "#0ECB81"
    }
  };

  const header = headerByTopic[topic] || headerByTopic.candlesticks;

  const common = `
    <rect
      width="${WIDTH}"
      height="${HEIGHT}"
      fill="#0B0E11"
    />

    <text
      x="70"
      y="70"
      fill="${header.accent}"
      font-size="34"
      font-family="Arial"
      font-weight="bold"
    >
      ${header.title}
    </text>
  `;

  if (topic === "rsi") {
    return `
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${WIDTH}"
  height="${HEIGHT}"
>
${common}

<text
  x="70"
  y="125"
  fill="#848E9C"
  font-size="22"
  font-family="Arial"
>
RSI — Relative Strength Index
</text>

<line x1="100" y1="250" x2="1300" y2="250"
  stroke="#F6465D" stroke-width="3"/>

<line x1="100" y1="425" x2="1300" y2="425"
  stroke="#848E9C" stroke-width="2"/>

<line x1="100" y1="600" x2="1300" y2="600"
  stroke="#0ECB81" stroke-width="3"/>

<text x="115" y="235"
  fill="#F6465D"
  font-size="26"
  font-family="Arial">
70 — Overbought zone
</text>

<text x="115" y="410"
  fill="#848E9C"
  font-size="26"
  font-family="Arial">
50 — Neutral zone
</text>

<text x="115" y="585"
  fill="#0ECB81"
  font-size="26"
  font-family="Arial">
30 — Oversold zone
</text>

<path
  d="
  M100 520
  C180 500 220 430 280 470
  C350 515 400 590 470 540
  C540 490 570 330 650 350
  C720 370 760 240 830 290
  C900 340 930 440 1000 400
  C1070 360 1100 250 1160 300
  C1210 340 1250 400 1300 370
  "
  fill="none"
  stroke="#F0B90B"
  stroke-width="6"
  stroke-linecap="round"
  stroke-linejoin="round"
/>

<text x="70" y="760"
  fill="#F0F0F0"
  font-size="23"
  font-family="Arial">
RSI is a momentum indicator. Always interpret it with trend,
support/resistance and volume.
</text>

</svg>
`;
  }

  if (topic === "breakout") {
    return `
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${WIDTH}"
  height="${HEIGHT}"
>
${common}

<text
  x="70"
  y="125"
  fill="#848E9C"
  font-size="22"
  font-family="Arial"
>
Breakout + Retest
</text>

<line
  x1="150"
  y1="430"
  x2="1250"
  y2="430"
  stroke="#F6465D"
  stroke-width="5"
  stroke-dasharray="14 10"
/>

<text
  x="170"
  y="405"
  fill="#F6465D"
  font-size="25"
  font-family="Arial"
>
Resistance
</text>

<path
  d="
  M150 650
  L250 590
  L350 620
  L450 540
  L550 580
  L650 450
  L750 360
  L850 250
  L950 320
  L1050 430
  L1150 390
  L1250 300
  "
  fill="none"
  stroke="#0ECB81"
  stroke-width="7"
  stroke-linecap="round"
/>

<circle cx="650" cy="450" r="11"
  fill="#0ECB81"/>

<text
  x="580"
  y="500"
  fill="#0ECB81"
  font-size="24"
  font-family="Arial"
>
BREAKOUT
</text>

<circle cx="1050" cy="430" r="11"
  fill="#F0B90B"/>

<text
  x="960"
  y="480"
  fill="#F0B90B"
  font-size="24"
  font-family="Arial"
>
RETEST
</text>

<text
  x="70"
  y="760"
  fill="#F0F0F0"
  font-size="23"
  font-family="Arial"
>
A stronger breakout is generally supported by a convincing close
and increased volume. A retest can provide additional confirmation.
</text>

</svg>
`;
  }

  return `
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${WIDTH}"
  height="${HEIGHT}"
>
${common}

<text
  x="70"
  y="125"
  fill="#848E9C"
  font-size="22"
  font-family="Arial"
>
Candlestick Anatomy
</text>

<!-- Wick -->
<line
  x1="700"
  y1="200"
  x2="700"
  y2="650"
  stroke="#F0F0F0"
  stroke-width="6"
/>

<!-- Candle -->
<rect
  x="620"
  y="330"
  width="160"
  height="210"
  fill="#0ECB81"
  rx="4"
/>

<text
  x="820"
  y="225"
  fill="#F0F0F0"
  font-size="25"
  font-family="Arial"
>
HIGH
</text>

<line
  x1="790"
  y1="210"
  x2="760"
  y2="210"
  stroke="#848E9C"
  stroke-width="2"
/>

<text
  x="820"
  y="350"
  fill="#0ECB81"
  font-size="25"
  font-family="Arial"
>
CLOSE
</text>

<text
  x="820"
  y="525"
  fill="#0ECB81"
  font-size="25"
  font-family="Arial"
>
OPEN
</text>

<text
  x="820"
  y="665"
  fill="#F0F0F0"
  font-size="25"
  font-family="Arial"
>
LOW
</text>

<text
  x="70"
  y="760"
  fill="#F0F0F0"
  font-size="23"
  font-family="Arial"
>
The candle body shows open and close.
The wicks show the highest and lowest traded prices.
</text>

</svg>
`;
}

function createMoversSvg(movers) {
  const max =
    Math.max(
      ...movers.map(x =>
        Math.abs(Number(x.change))
      ),
      1
    );

  let bars = "";

  movers.forEach((coin, i) => {
    const value = Number(
      coin.change
    );

    const y = 180 + i * 110;

    const width =
      Math.abs(value) / max * 850;

    const positive = value >= 0;

    const x = positive
      ? 400
      : 400 - width;

    const color = positive
      ? "#0ECB81"
      : "#F6465D";

    bars += `
      <text
        x="80"
        y="${y + 38}"
        fill="#F0F0F0"
        font-size="25"
        font-family="Arial"
        font-weight="bold"
      >
        $${escapeXml(coin.asset)}
      </text>

      <rect
        x="${x}"
        y="${y}"
        width="${width}"
        height="55"
        fill="${color}"
        rx="5"
      />

      <text
        x="${positive ? x + width + 15 : x - 15}"
        y="${y + 37}"
        text-anchor="${positive ? "start" : "end"}"
        fill="${color}"
        font-size="24"
        font-family="Arial"
        font-weight="bold"
      >
        ${value >= 0 ? "+" : ""}${value.toFixed(2)}%
      </text>
    `;
  });

  return `
<svg
  xmlns="http://www.w3.org/2000/svg"
  width="${WIDTH}"
  height="${HEIGHT}"
>
  <rect
    width="${WIDTH}"
    height="${HEIGHT}"
    fill="#0B0E11"
  />

  <text
    x="70"
    y="70"
    fill="#F0F0F0"
    font-size="34"
    font-family="Arial"
    font-weight="bold"
  >
    Binance Spot — Top Movers
  </text>

  <text
    x="70"
    y="115"
    fill="#848E9C"
    font-size="21"
    font-family="Arial"
  >
    Current 24H price movement
  </text>

  <line
    x1="400"
    y1="150"
    x2="400"
    y2="700"
    stroke="#2B3139"
    stroke-width="2"
  />

  ${bars}

  <text
    x="70"
    y="790"
    fill="#5E6673"
    font-size="16"
    font-family="Arial"
  >
    Real Binance Spot market data
  </text>
</svg>
`;
}

async function saveSvgAsPng(svg, output) {
  await sharp(
    Buffer.from(svg)
  )
    .png()
    .toFile(output);
}

async function main() {
  const input = process.argv[2];
  const output = process.argv[3];
  const mode = process.argv[4];
  const variantIndex = Number(process.argv[5]) || 0;

  if (!input || !output || !mode) {
    throw new Error(
      "Usage: node bot/chart.mjs <input> <output> <mode>"
    );
  }

  fs.mkdirSync(
    output.substring(
      0,
      output.lastIndexOf("/")
    ) || ".",
    { recursive: true }
  );

  if (mode === "analysis") {
    const symbol = input;

    console.log(
      `Creating 4H Binance chart for ${symbol}...`
    );

    const candles =
      await getKlines(symbol);

    if (candles.length < 50) {
      throw new Error(
        "Not enough Binance candle data."
      );
    }

    const asset = symbol.replace("USDT", "");
    const iconDataUri = await fetchCoinIcon(asset);
    const orderBook = await getOrderBook(symbol);

    const svg =
      createAnalysisSvg(
        symbol,
        candles,
        iconDataUri,
        orderBook,
        variantIndex
      );

    await saveSvgAsPng(
      svg,
      output
    );

    console.log(
      `4H chart created: ${output}`
    );

    return;
  }

  if (mode === "coincard") {
    const symbol = input;

    const candles =
      await getKlines(symbol);

    if (candles.length < 6) {
      throw new Error(
        "Not enough Binance candle data."
      );
    }

    const asset = symbol.replace("USDT", "");
    const iconDataUri = await fetchCoinIcon(asset);

    if (!iconDataUri) {
      /*
       * No real picture exists for this coin — don't produce
       * a coin-card image at all rather than a card with a
       * placeholder badge. Leaving the output file unwritten
       * makes runChart()'s existsSync check return null, which
       * the caller already handles gracefully (falls back to
       * chart-only or drops out of an image array cleanly).
       */
      console.log(
        `No public icon found for ${asset} — skipping coin card.`
      );

      return;
    }

    const svg =
      createCoinCardSvg(
        symbol,
        candles,
        iconDataUri,
        variantIndex
      );

    await saveSvgAsPng(
      svg,
      output
    );

    console.log(
      `Coin card created: ${output}`
    );

    return;
  }

  if (mode === "education") {
    const svg =
      createEducationSvg(input);

    await saveSvgAsPng(
      svg,
      output
    );

    console.log(
      `Education image created: ${output}`
    );

    return;
  }

  if (mode === "movers") {
    const movers =
      JSON.parse(input);

    const svg =
      createMoversSvg(
        movers
      );

    await saveSvgAsPng(
      svg,
      output
    );

    console.log(
      `Movers image created: ${output}`
    );

    return;
  }

  throw new Error(
    `Unknown chart mode: ${mode}`
  );
}

/*
 * Exported for bot/test.mjs.
 */
export {
  sma,
  ema,
  formatPrice,
  escapeXml,
  compactNumber,
  linePath,
  coinBadgeSvg,
  createAnalysisSvg,
  createCoinCardSvg,
  createEducationSvg,
  createMoversSvg,
  getJson,
  getKlines,
  getOrderBook,
  fetchCoinIcon,
  saveSvgAsPng,
  main
};

/*
 * Only auto-run when executed directly (node bot/chart.mjs
 * <input> <output> <mode>), not when imported for tests.
 */
if (
  process.argv[1] &&
  import.meta.url === `file://${process.argv[1]}`
) {
  main().catch(err => {
    console.error(
      "Chart error:",
      err
    );

    process.exit(1);
  });
}
