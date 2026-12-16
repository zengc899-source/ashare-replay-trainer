/**
 * 行情数据模块 (marketData.js)
 * 职责：
 * 1. 与本地 Python 服务通信，读取本地缓存真实行情或触发合规联网更新；
 * 2. 严格按当前回放时间截断数据，杜绝任何未来数据与未来指标泄露；
 * 3. 从真实日线聚合周线、月线、年线（包含当前交易日截至当前分钟的实时聚合）；
 * 4. 纯因果计算 MA 与 MACD 指标。
 */

let _staticMode = false;

export function isStaticSiteMode() {
  return _staticMode;
}

export async function fetchStockList() {
  try {
    const res = await fetch('/api/stocks');
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      _staticMode = false;
      return res.json();
    }
  } catch {
    // fallback to static site data
  }
  _staticMode = true;
  const res = await fetch('./static_data/stocks.json');
  if (!res.ok) throw new Error(`获取股票列表失败 (HTTP ${res.status})`);
  return res.json();
}

export async function fetchStockData(code) {
  if (_staticMode) {
    const res = await fetch(`./static_data/stock_${encodeURIComponent(code)}.json`);
    if (!res.ok) throw new Error(`公开网站暂未打包 ${code} 的行情数据`);
    return res.json();
  }
  const res = await fetch(`/api/stock/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || `获取股票 ${code} 数据失败`);
    err.missingData = Boolean(data.missingData);
    throw err;
  }
  return data;
}

export async function fetchIndexData(code = 'sh.000001') {
  if (_staticMode) {
    const res = await fetch(`./static_data/index_${encodeURIComponent(code)}.json`);
    if (!res.ok) throw new Error(`公开网站暂未打包指数 ${code} 数据`);
    return res.json();
  }
  const res = await fetch(`/api/index/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) {
    const err = new Error(data.error || `获取指数 ${code} 数据失败`);
    err.missingData = Boolean(data.missingData);
    throw err;
  }
  return data;
}

export async function fetchEventsData(code) {
  if (_staticMode) {
    const res = await fetch(`./static_data/events_${encodeURIComponent(code)}.json`);
    if (!res.ok) return { code, events: [] };
    return res.json();
  }
  const res = await fetch(`/api/events/${encodeURIComponent(code)}`);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `获取事件列表失败`);
  return data;
}

export async function fetchCampaignsList() {
  if (_staticMode) {
    const res = await fetch('./static_data/campaigns.json');
    if (!res.ok) return { campaigns: [] };
    return res.json();
  }
  try {
    const res = await fetch('/api/campaigns');
    const ct = res.headers.get('content-type') || '';
    if (res.ok && ct.includes('application/json')) {
      return res.json();
    }
  } catch {
    // fallback
  }
  const res = await fetch('./static_data/campaigns.json');
  if (!res.ok) return { campaigns: [] };
  return res.json();
}

export async function refreshSymbolOnline(code, kind = 'stock') {
  if (_staticMode) {
    throw new Error('当前为公开网页版（已内置 32 只股票 5 年日线 + 近 5 个月真实 5 分钟 K 线）；如需自行联网更新最新交易日，请使用本地客户端版本或由站长统一更新发布。');
  }
  const res = await fetch('/api/refresh', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, kind }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || '联网更新失败');
  }
  return data;
}

export async function fetchIntradayRangeOnline(code, startDate, endDate) {
  if (_staticMode) {
    throw new Error('公开网页版仅提供已打包的近 5 个月真实 5 分钟 K 线，不支持在线临时拉取更早分时；请使用本地客户端版本按需拉取。');
  }
  const res = await fetch('/api/fetch-intraday', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, startDate, endDate }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error || '拉取真实 5 分钟 K 线失败');
  }
  return data;
}

/**
 * 严格无未来泄露：获取截至当前回放时刻可见的日线数组。
 * - cursorDate 之前的交易日：完整真实日线；
 * - cursorDate 当天：
 *   * 若处于 pre_market（盘前），不显示当日尚未开盘的 K 线；
 *   * 若处于 intraday（盘中），仅由已经播放出的真实分时 K 线实时合成当日进行中的 OHLCV（绝不使用当日最终收盘价）；
 *   * 若处于 day_end（收盘后）或该日为日线步进模式且已步进完成，才展示当日完整真实日线。
 */
export function getVisibleDailyBars(stockData, cursorDate, dayPhase, visibleIntradayBars = []) {
  if (!stockData || !Array.isArray(stockData.daily)) return [];
  const pastBars = [];
  let todayOfficial = null;

  for (const bar of stockData.daily) {
    if (bar.date < cursorDate) {
      pastBars.push(bar);
    } else if (bar.date === cursorDate) {
      todayOfficial = bar;
      break;
    } else {
      break;
    }
  }

  if (dayPhase === 'pre_market') {
    return pastBars;
  }

  if (dayPhase === 'intraday') {
    if (visibleIntradayBars && visibleIntradayBars.length > 0) {
      const first = visibleIntradayBars[0];
      const last = visibleIntradayBars[visibleIntradayBars.length - 1];
      let high = first.high;
      let low = first.low;
      let volume = 0;
      let amount = 0;
      for (const b of visibleIntradayBars) {
        if (b.high > high) high = b.high;
        if (b.low < low) low = b.low;
        volume += b.volume || 0;
        amount += b.amount || 0;
      }
      pastBars.push({
        date: cursorDate,
        open: first.open,
        high,
        low,
        close: last.close,
        volume,
        amount,
        preclose: todayOfficial ? todayOfficial.preclose : (pastBars.length ? pastBars[pastBars.length - 1].close : null),
        tradestatus: todayOfficial ? todayOfficial.tradestatus : 1,
        isPartial: true,
      });
    }
    return pastBars;
  }

  // day_end
  if (todayOfficial) {
    pastBars.push(todayOfficial);
  }
  return pastBars;
}

/**
 * 严格无未来泄露的大盘日线截取：
 * 盘中仅显示昨日及以前大盘日线，避免提前泄露大盘当日收盘；收盘后揭示当日大盘日线。
 */
export function getVisibleIndexBars(indexData, cursorDate, dayPhase) {
  if (!indexData || !Array.isArray(indexData.daily)) return [];
  const includeToday = dayPhase === 'day_end';
  return indexData.daily.filter((b) => (includeToday ? b.date <= cursorDate : b.date < cursorDate));
}

function getISOWeekKey(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  const dayNum = dt.getUTCDay() || 7;
  dt.setUTCDate(dt.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(dt.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((dt - yearStart) / 86400000 + 1) / 7);
  return `${dt.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
}

/**
 * 将可见真实日线聚合为日线 / 周线 / 月线 / 年线。
 * 严格基于已截断的 visibleDailyBars 计算，绝不包含任何未来数据。
 */
export function aggregatePeriodBars(visibleDailyBars, period = '1d') {
  if (!visibleDailyBars || visibleDailyBars.length === 0) return [];
  if (period === '1d') return visibleDailyBars;

  const groups = new Map();
  for (const bar of visibleDailyBars) {
    let key;
    if (period === '1w') {
      key = getISOWeekKey(bar.date);
    } else if (period === '1M') {
      key = bar.date.slice(0, 7);
    } else if (period === '1Y') {
      key = bar.date.slice(0, 4);
    } else {
      key = bar.date;
    }

    if (!groups.has(key)) {
      groups.set(key, {
        periodKey: key,
        date: bar.date, // 显示该周期截至当前的最新日期
        startDate: bar.date,
        open: bar.open,
        high: bar.high,
        low: bar.low,
        close: bar.close,
        volume: bar.volume || 0,
        amount: bar.amount || 0,
        isPartial: Boolean(bar.isPartial),
      });
    } else {
      const g = groups.get(key);
      g.date = bar.date;
      if (bar.high > g.high) g.high = bar.high;
      if (bar.low < g.low) g.low = bar.low;
      g.close = bar.close;
      g.volume += bar.volume || 0;
      g.amount += bar.amount || 0;
      if (bar.isPartial) g.isPartial = true;
    }
  }

  return Array.from(groups.values());
}

/**
 * 纯因果简单移动平均线（MA），每个点仅依赖该点及之前的收盘价。
 */
export function computeMA(bars, periods = [5, 10, 20, 60]) {
  const result = {};
  for (const p of periods) {
    const arr = new Array(bars.length).fill(null);
    let sum = 0;
    for (let i = 0; i < bars.length; i++) {
      sum += bars[i].close;
      if (i >= p) sum -= bars[i - p].close;
      if (i >= p - 1) {
        arr[i] = Number((sum / p).toFixed(4));
      }
    }
    result[p] = arr;
  }
  return result;
}

/**
 * 纯因果 MACD (12, 26, 9) 计算，绝不泄露未来。
 */
export function computeMACD(bars, fast = 12, slow = 26, signal = 9) {
  const n = bars.length;
  const dif = new Array(n).fill(null);
  const dea = new Array(n).fill(null);
  const hist = new Array(n).fill(null);
  if (n === 0) return { dif, dea, hist };

  const kFast = 2 / (fast + 1);
  const kSlow = 2 / (slow + 1);
  const kSig = 2 / (signal + 1);

  let emaFast = bars[0].close;
  let emaSlow = bars[0].close;
  let emaDea = 0;

  for (let i = 0; i < n; i++) {
    const c = bars[i].close;
    if (i > 0) {
      emaFast = c * kFast + emaFast * (1 - kFast);
      emaSlow = c * kSlow + emaSlow * (1 - kSlow);
    }
    const d = emaFast - emaSlow;
    emaDea = i === 0 ? d : d * kSig + emaDea * (1 - kSig);
    const h = (d - emaDea) * 2;
    dif[i] = Number(d.toFixed(4));
    dea[i] = Number(emaDea.toFixed(4));
    hist[i] = Number(h.toFixed(4));
  }
  return { dif, dea, hist };
}
