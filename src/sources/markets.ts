import type { Market, MarketQuote } from '../types';
import { cached } from '../util';

/**
 * 30 days of daily closes per symbol from Yahoo Finance's public chart endpoint.
 * Unofficial but long-lived; BTC falls back to CoinGecko if Yahoo refuses.
 */
export async function fetchMarkets(markets: Market[]): Promise<MarketQuote[]> {
  return Promise.all(markets.map((m) => cached(`mkt:${m.symbol}`, 900, async () => {
    let series: number[] = [];
    try {
      series = await yahoo(m.symbol);
    } catch (e) {
      if (m.symbol.startsWith('BTC')) series = await coingeckoBtc();
      else throw e;
    }
    const price = series[series.length - 1];
    const first = series[0];
    return { label: m.label, prefix: m.prefix || '', price, changePct: ((price - first) / first) * 100, series };
  })));
}

async function yahoo(symbol: string): Promise<number[]> {
  const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?range=1mo&interval=1d`, {
    headers: { 'user-agent': 'Mozilla/5.0 (macboard dashboard)' }
  });
  if (!res.ok) throw new Error(`markets ${symbol} HTTP ${res.status}`);
  const j = await res.json() as any;
  const r = j.chart?.result?.[0];
  const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close || [];
  const live: number | undefined = r?.meta?.regularMarketPrice;
  const out = closes.filter((x): x is number => typeof x === 'number');
  if (live) out[out.length - 1] = live;
  if (out.length < 2) throw new Error(`markets ${symbol}: no data`);
  return out;
}

async function coingeckoBtc(): Promise<number[]> {
  const res = await fetch('https://api.coingecko.com/api/v3/coins/bitcoin/market_chart?vs_currency=usd&days=30&interval=daily');
  if (!res.ok) throw new Error(`coingecko HTTP ${res.status}`);
  const j = await res.json() as any;
  return (j.prices as [number, number][]).map((p) => p[1]);
}
