/**
 * K 线视图模块 (chartView.js)
 * 纯 HTML5 Canvas 高清（HiDPI）绘图，零外部 CDN 依赖，离线可用。
 * 支持：
 * 1. 当日分时（真实 5 分钟 / 1 分钟 K 线 + 均价线 + 涨跌停线 + 成交量 + 买卖点 B/S 标记 + 十字光标）
 * 2. 多年历史 K 线（日线 / 周线 / 月线 / 年线 + MA5/10/20/60 + 成交量 + MACD + 买卖点 B/S 标记 + 缩放/拖拽 + 十字光标）
 * 3. 上证指数大盘同步对照迷你图
 * 4. 资金曲线图（含买卖点标记与个股买持基准对照）
 */

import { computeMA, computeMACD } from './marketData.js?v=1797415450';

const COLORS = {
  bg: '#0d1117',
  panelBg: '#11161f',
  grid: '#1e2633',
  axisText: '#8b949e',
  text: '#e6edf3',
  up: '#ef4444',       // A股红涨
  down: '#22c55e',     // A股绿跌
  flat: '#9ca3af',
  vwap: '#f59e0b',
  ma5: '#facc15',
  ma10: '#38bdf8',
  ma20: '#c084fc',
  ma60: '#fb923c',
  dif: '#38bdf8',
  dea: '#f59e0b',
  buyMarker: '#f97316',
  sellMarker: '#06b6d4',
  limitUp: 'rgba(239, 68, 68, 0.45)',
  limitDown: 'rgba(34, 197, 94, 0.45)',
  prevClose: 'rgba(148, 163, 184, 0.5)',
  crosshair: 'rgba(148, 163, 184, 0.65)',
  equity: '#38bdf8',
  benchmark: '#a78bfa',
};

function setupHiDPI(canvas) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  // 使用 clientWidth/clientHeight 以兼容手机 CSS 90° 强制横屏旋转后的真实画布宽高
  const w = Math.max(280, Math.floor(canvas.clientWidth || rect.width));
  const h = Math.max(50, Math.floor(canvas.clientHeight || rect.height));
  if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { ctx, w, h };
}

function fmtNum(v, digits = 2) {
  if (v === null || v === undefined || Number.isNaN(v)) return '--';
  return Number(v).toFixed(digits);
}

function fmtVol(v) {
  if (!v) return '0';
  if (v >= 1e8) return `${(v / 1e8).toFixed(2)}亿`;
  if (v >= 1e4) return `${(v / 1e4).toFixed(1)}万`;
  return `${Math.round(v)}`;
}

export class ChartViewController {
  constructor({ mainCanvas, indexCanvas, tooltipEl }) {
    this.mainCanvas = mainCanvas;
    this.indexCanvas = indexCanvas;
    this.tooltipEl = tooltipEl;

    this.mode = 'intraday'; // 'intraday' | 'kline'
    this.intradayStyle = 'line'; // 'line' (分时折线) | 'candle' (5分钟K线蜡烛)
    this.klinePeriod = '1d'; // '1d' | '1w' | '1M' | '1Y'
    this.showMA = true;
    this.showMACD = true;

    // 历史 K 线缩放与平移状态（默认展示 120 根日线，最高可缩放到全量 5 年 1500 根）
    this.visibleCount = 120;
    this.panOffset = 0; // 距离最右侧的偏移根数（0=贴右）
    this.hoverX = null;
    this.hoverY = null;
    this._isDragging = false;
    this._dragStartX = 0;
    this._dragStartOffset = 0;
    this._totalBarsCount = 0;
    this.onViewportChange = null;

    this._lastPayload = null;
    this._bindInteractions();
  }

  _bindInteractions() {
    const c = this.mainCanvas;
    c.addEventListener('mousemove', (e) => {
      const rect = c.getBoundingClientRect();
      this.hoverX = e.clientX - rect.left;
      this.hoverY = e.clientY - rect.top;
      if (!this._isDragging && this._lastPayload) {
        this.render(this._lastPayload);
      }
    });

    window.addEventListener('mousemove', (e) => {
      if (!this._isDragging || this.mode !== 'kline') return;
      const rect = c.getBoundingClientRect();
      const dx = e.clientX - this._dragStartX;
      const pxPerBar = Math.max(2, (rect.width - 90) / Math.max(10, Math.min(this.visibleCount, this._totalBarsCount || this.visibleCount)));
      const barsDelta = Math.round(dx / pxPerBar);
      const count = Math.min(this.visibleCount, this._totalBarsCount);
      const maxOffset = Math.max(0, this._totalBarsCount - count);
      this.panOffset = Math.max(0, Math.min(maxOffset, this._dragStartOffset + barsDelta));
      if (this._lastPayload) this.render(this._lastPayload);
    });

    c.addEventListener('mouseleave', () => {
      this.hoverX = null;
      this.hoverY = null;
      if (this.tooltipEl) this.tooltipEl.style.display = 'none';
      if (!this._isDragging && this._lastPayload) this.render(this._lastPayload);
    });

    c.addEventListener('mousedown', (e) => {
      if (this.mode !== 'kline') return;
      e.preventDefault();
      this._isDragging = true;
      this._dragStartX = e.clientX;
      this._dragStartOffset = this.panOffset;
      c.style.cursor = 'grabbing';
    });

    window.addEventListener('mouseup', () => {
      if (this._isDragging) {
        this._isDragging = false;
        c.style.cursor = this.mode === 'kline' ? 'grab' : 'crosshair';
      }
    });

    // 移动端/触控板左右滑动支持（兼容 CSS 90° / 270° 强制横屏模式）
    c.addEventListener(
      'touchstart',
      (e) => {
        if (this.mode !== 'kline' || e.touches.length !== 1) return;
        this._isDragging = true;
        const rotCw = document.body.classList.contains('mobile-force-landscape');
        const rotCcw = document.body.classList.contains('mobile-force-landscape-ccw');
        this._dragStartX = rotCw || rotCcw ? e.touches[0].clientY : e.touches[0].clientX;
        this._dragStartOffset = this.panOffset;
      },
      { passive: true }
    );

    c.addEventListener(
      'touchmove',
      (e) => {
        if (!this._isDragging || this.mode !== 'kline' || e.touches.length !== 1) return;
        e.preventDefault();
        const rect = c.getBoundingClientRect();
        const rotCw = document.body.classList.contains('mobile-force-landscape');
        const rotCcw = document.body.classList.contains('mobile-force-landscape-ccw');
        const rotated = rotCw || rotCcw;
        const curPos = rotated ? e.touches[0].clientY : e.touches[0].clientX;
        const axisLen = rotated ? rect.height : rect.width;
        const rawDx = curPos - this._dragStartX;
        const dx = rotCcw ? -rawDx : rawDx;
        const barsDelta = Math.round(dx / Math.max(3, (axisLen - 90) / this.visibleCount));
        const count = Math.min(this.visibleCount, this._totalBarsCount);
        const maxOffset = Math.max(0, this._totalBarsCount - count);
        this.panOffset = Math.max(0, Math.min(maxOffset, this._dragStartOffset + barsDelta));
        if (this._lastPayload) this.render(this._lastPayload);
      },
      { passive: false }
    );

    c.addEventListener('touchend', () => {
      this._isDragging = false;
    });

    c.addEventListener(
      'wheel',
      (e) => {
        if (this.mode !== 'kline') return;
        e.preventDefault();
        // 支持触控板双指横向滑动或按住 Shift + 滚轮左右平移时间轴
        if (Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey) {
          const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
          const step = Math.max(2, Math.round(this.visibleCount * 0.08));
          this.panBy(delta > 0 ? -step : step);
          return;
        }
        const factor = e.deltaY > 0 ? 1.18 : 0.85;
        this.visibleCount = Math.max(12, Math.min(1500, Math.round(this.visibleCount * factor)));
        if (this._lastPayload) this.render(this._lastPayload);
      },
      { passive: false }
    );
  }

  setMode(mode) {
    this.mode = mode;
    this.mainCanvas.style.cursor = mode === 'kline' ? 'grab' : 'crosshair';
    if (mode === 'kline') {
      this.panOffset = 0;
    }
    if (this._lastPayload) this.render(this._lastPayload);
  }

  setIntradayStyle(style) {
    this.intradayStyle = style === 'candle' ? 'candle' : 'line';
    if (this._lastPayload) this.render(this._lastPayload);
  }

  setPeriod(period) {
    this.klinePeriod = period;
    this.panOffset = 0;
    if (period === '1Y') this.visibleCount = 10;
    else if (period === '1M') this.visibleCount = 24;
    else if (period === '1w') this.visibleCount = 60;
    else this.visibleCount = 120;
    if (this._lastPayload) this.render(this._lastPayload);
  }

  zoomIn() {
    this.visibleCount = Math.max(20, Math.round(this.visibleCount * 0.72));
    if (this._lastPayload) this.render(this._lastPayload);
  }

  zoomOut() {
    this.visibleCount = Math.min(1500, Math.round(this.visibleCount * 1.4));
    if (this._lastPayload) this.render(this._lastPayload);
  }

  fitAllHistory() {
    this.visibleCount = Math.max(30, Math.min(1500, this._totalBarsCount || 1500));
    this.panOffset = 0;
    if (this._lastPayload) this.render(this._lastPayload);
  }

  resetToLatest() {
    this.panOffset = 0;
    if (this._lastPayload) this.render(this._lastPayload);
  }

  panBy(deltaBars) {
    const maxOffset = Math.max(0, this._totalBarsCount - Math.min(this.visibleCount, this._totalBarsCount));
    this.panOffset = Math.max(0, Math.min(maxOffset, this.panOffset + deltaBars));
    if (this._lastPayload) this.render(this._lastPayload);
  }

  /**
   * 滚动条设置位置：ratio=0 表示最左侧（最早历史），ratio=1 表示最右侧（最新当前时间）。
   */
  setScrollRatio(ratio) {
    const count = Math.min(this.visibleCount, this._totalBarsCount);
    const maxOffset = Math.max(0, this._totalBarsCount - count);
    const clamped = Math.max(0, Math.min(1, Number(ratio)));
    this.panOffset = Math.round((1 - clamped) * maxOffset);
    if (this._lastPayload) this.render(this._lastPayload);
  }

  render(payload) {
    this._lastPayload = payload;
    if (this.mode === 'intraday') {
      this._renderIntraday(payload);
    } else {
      this._renderKline(payload);
    }
    if (this.indexCanvas && payload.indexBars) {
      this._renderIndexMini(payload.indexBars, payload.indexMeta, payload.currentDate, payload.dayPhase);
    }
  }

  _renderIntraday(payload) {
    const { ctx, w, h } = setupHiDPI(this.mainCanvas);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);

    const bars = payload.visibleIntradayBars || [];
    const totalSlots = Math.max(48, payload.totalDaySlots || 48);
    const prevClose = payload.prevClose;
    const { limitUp, limitDown } = payload.limits || {};
    const dayTrades = (payload.trades || []).filter((t) => t.date === payload.currentDate);

    const padL = 64;
    const padR = 56;
    const padT = 34;
    const padB = 26;
    const volH = Math.floor((h - padT - padB) * 0.24);
    const priceH = h - padT - padB - volH - 14;
    const plotW = w - padL - padR;

    // 顶部标注水印（来源、日期、频率、复权）
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px system-ui, -apple-system, sans-serif';
    const metaText = `${payload.stockMeta.name} (${payload.stockMeta.symbol})  |  ${payload.intradayLabel}  |  ${payload.adjustType}  |  来源：${payload.source}`;
    ctx.fillText(metaText, padL, 20);

    if (!payload.hasIntraday) {
      ctx.fillStyle = '#f59e0b';
      ctx.font = 'bold 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('当日缺少本地真实分时 K 线数据（严禁插值补线）', w / 2, h / 2 - 14);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText('可点击上方「拉取该区间真实 5 分钟 K 线」或切换至「多年 K 线总览」/ 点击「推进至收盘」', w / 2, h / 2 + 14);
      ctx.textAlign = 'left';
      if (this.tooltipEl) this.tooltipEl.style.display = 'none';
      return;
    }

    if (bars.length === 0) {
      ctx.fillStyle = '#38bdf8';
      ctx.font = 'bold 15px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`${payload.currentDate} 盘前准备阶段（09:15）`, w / 2, h / 2 - 12);
      ctx.fillStyle = '#94a3b8';
      ctx.font = '13px system-ui, sans-serif';
      ctx.fillText('请先阅读右侧盘前利好/利空消息，点击「播放」或「步进」进入连续竞价时段', w / 2, h / 2 + 14);
      ctx.textAlign = 'left';
      if (this.tooltipEl) this.tooltipEl.style.display = 'none';
      return;
    }

    // 计算价格纵轴范围（围绕昨收对称或包络当日高低）
    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 1;
    for (const b of bars) {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
      if (b.volume > maxVol) maxVol = b.volume;
    }
    if (prevClose) {
      minP = Math.min(minP, prevClose);
      maxP = Math.max(maxP, prevClose);
    }
    const span = Math.max(0.04, maxP - minP);
    minP -= span * 0.12;
    maxP += span * 0.12;

    const yOfPrice = (p) => padT + ((maxP - p) / (maxP - minP)) * priceH;
    const xOfIdx = (i) => padL + ((i + 0.5) / totalSlots) * plotW;

    // 背景网格与价格刻度
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    const gridRows = 4;
    for (let i = 0; i <= gridRows; i++) {
      const y = padT + (i / gridRows) * priceH;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      const priceVal = maxP - (i / gridRows) * (maxP - minP);
      ctx.fillStyle = COLORS.axisText;
      ctx.font = '11px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(fmtNum(priceVal, 2), padL - 6, y + 4);

      if (prevClose) {
        const pct = ((priceVal - prevClose) / prevClose) * 100;
        ctx.fillStyle = pct > 0.01 ? COLORS.up : pct < -0.01 ? COLORS.down : COLORS.axisText;
        ctx.textAlign = 'left';
        ctx.fillText(`${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%`, padL + plotW + 6, y + 4);
      }
    }
    ctx.textAlign = 'left';

    // 午间分界虚线（第 24 根，11:30 / 13:00）
    const midX = padL + (24 / totalSlots) * plotW;
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.beginPath();
    ctx.moveTo(midX, padT);
    ctx.lineTo(midX, h - padB);
    ctx.stroke();
    ctx.restore();

    // 昨收参考线
    if (prevClose && prevClose >= minP && prevClose <= maxP) {
      const yPrev = yOfPrice(prevClose);
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = COLORS.prevClose;
      ctx.beginPath();
      ctx.moveTo(padL, yPrev);
      ctx.lineTo(padL + plotW, yPrev);
      ctx.stroke();
      ctx.restore();
    }

    // 涨停/跌停线（在可视范围内时绘制）
    if (limitUp && limitUp <= maxP && limitUp >= minP) {
      const yUp = yOfPrice(limitUp);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = COLORS.limitUp;
      ctx.beginPath();
      ctx.moveTo(padL, yUp);
      ctx.lineTo(padL + plotW, yUp);
      ctx.stroke();
      ctx.fillStyle = COLORS.up;
      ctx.font = '10px sans-serif';
      ctx.fillText(`涨停 ${limitUp.toFixed(2)}`, padL + 4, yUp - 3);
      ctx.restore();
    }
    if (limitDown && limitDown <= maxP && limitDown >= minP) {
      const yDn = yOfPrice(limitDown);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = COLORS.limitDown;
      ctx.beginPath();
      ctx.moveTo(padL, yDn);
      ctx.lineTo(padL + plotW, yDn);
      ctx.stroke();
      ctx.fillStyle = COLORS.down;
      ctx.font = '10px sans-serif';
      ctx.fillText(`跌停 ${limitDown.toFixed(2)}`, padL + 4, yDn + 11);
      ctx.restore();
    }

    // 真实 5 分钟数据：支持「分时折线（默认）」或「5 分钟 K 线蜡烛」+ 成交量 + 均价线 (VWAP)
    const barW = Math.max(3, Math.min(12, (plotW / totalSlots) * 0.68));
    const volTop = padT + priceH + 14;
    let cumAmt = 0;
    let cumVol = 0;
    const vwapPts = [];
    const pricePts = [];

    for (let i = 0; i < bars.length; i++) {
      const b = bars[i];
      const x = xOfIdx(i);
      const isUp = b.close >= b.open;
      const color = b.close > b.open ? COLORS.up : b.close < b.open ? COLORS.down : COLORS.flat;

      pricePts.push({ x, y: yOfPrice(b.close) });

      if (this.intradayStyle === 'candle') {
        // 影线
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yOfPrice(b.high));
        ctx.lineTo(x, yOfPrice(b.low));
        ctx.stroke();

        // 实体
        const yO = yOfPrice(b.open);
        const yC = yOfPrice(b.close);
        const top = Math.min(yO, yC);
        const bodyH = Math.max(1.5, Math.abs(yC - yO));
        ctx.fillStyle = color;
        ctx.fillRect(x - barW / 2, top, barW, bodyH);
      }

      // 成交量柱
      const vh = (b.volume / maxVol) * volH;
      const volUp = i === 0 ? (prevClose ? b.close >= prevClose : isUp) : b.close >= bars[i - 1].close;
      ctx.fillStyle = volUp ? 'rgba(239, 68, 68, 0.55)' : 'rgba(34, 197, 94, 0.55)';
      ctx.fillRect(x - barW / 2, volTop + volH - vh, barW, vh);

      // 累计均价线
      const avgP = (b.open + b.high + b.low + b.close) / 4;
      cumAmt += b.amount > 0 ? b.amount : avgP * (b.volume || 1);
      cumVol += b.volume || 1;
      vwapPts.push({ x, y: yOfPrice(cumAmt / cumVol) });
    }

    // 分时折线模式：绘制价格折线 + 柔和面积渐变填充
    if (this.intradayStyle === 'line' && pricePts.length > 0) {
      if (pricePts.length > 1) {
        const grad = ctx.createLinearGradient(0, padT, 0, padT + priceH);
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0.01)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(pricePts[0].x, padT + priceH);
        for (let i = 0; i < pricePts.length; i++) {
          ctx.lineTo(pricePts[i].x, pricePts[i].y);
        }
        ctx.lineTo(pricePts[pricePts.length - 1].x, padT + priceH);
        ctx.closePath();
        ctx.fill();
      }

      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(pricePts[0].x, pricePts[0].y);
      for (let i = 1; i < pricePts.length; i++) {
        ctx.lineTo(pricePts[i].x, pricePts[i].y);
      }
      ctx.stroke();

      // 最新价端点高亮
      const lastPt = pricePts[pricePts.length - 1];
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.arc(lastPt.x, lastPt.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // 绘制均价线
    if (vwapPts.length > 1) {
      ctx.strokeStyle = COLORS.vwap;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(vwapPts[0].x, vwapPts[0].y);
      for (let i = 1; i < vwapPts.length; i++) {
        ctx.lineTo(vwapPts[i].x, vwapPts[i].y);
      }
      ctx.stroke();
    }

    // 绘制当日买卖点 B / S 标记
    for (const tr of dayTrades) {
      const idx = bars.findIndex((b) => b.time === tr.time);
      if (idx < 0) continue;
      const x = xOfIdx(idx);
      const b = bars[idx];
      const isBuy = tr.side === 'BUY';
      const y = isBuy ? Math.min(padT + priceH - 8, yOfPrice(b.low) + 14) : Math.max(padT + 14, yOfPrice(b.high) - 14);
      this._drawTradeBadge(ctx, x, y, isBuy ? 'B' : 'S', isBuy ? COLORS.buyMarker : COLORS.sellMarker);
    }

    // 时间轴刻度
    ctx.fillStyle = COLORS.axisText;
    ctx.font = '11px monospace';
    ctx.textAlign = 'center';
    const timeTicks = [
      { idx: 0, label: '09:35' },
      { idx: 11, label: '10:30' },
      { idx: 23, label: '11:30' },
      { idx: 35, label: '14:00' },
      { idx: 47, label: '15:00' },
    ];
    for (const tk of timeTicks) {
      if (tk.idx < totalSlots) {
        ctx.fillText(tk.label, xOfIdx(tk.idx), h - 8);
      }
    }
    ctx.textAlign = 'left';

    // 十字光标与浮窗
    if (this.hoverX !== null && this.hoverX >= padL && this.hoverX <= padL + plotW) {
      const rawIdx = Math.floor(((this.hoverX - padL) / plotW) * totalSlots);
      if (rawIdx >= 0 && rawIdx < bars.length) {
        const b = bars[rawIdx];
        const cx = xOfIdx(rawIdx);
        this._drawCrosshair(ctx, cx, this.hoverY, padL, padT, plotW, h - padT - padB);
        const pct = prevClose ? (((b.close - prevClose) / prevClose) * 100).toFixed(2) : '--';
        const matchedTrades = dayTrades.filter((t) => t.time === b.time);
        const tradeHtml = matchedTrades
          .map((t) => `<div style="color:${t.side === 'BUY' ? '#fb923c' : '#22d3ee'}">● ${t.side === 'BUY' ? '买入' : '卖出'} ${t.shares}股 @ ¥${t.price.toFixed(2)}</div>`)
          .join('');
        this._showTooltip(
          `<div><strong>${b.date} ${b.time}</strong> (${payload.intradayLabel})</div>
           <div>开: ${fmtNum(b.open)}  高: ${fmtNum(b.high)}</div>
           <div>低: ${fmtNum(b.low)}  收: ${fmtNum(b.close)} (${pct}%)</div>
           <div>量: ${fmtVol(b.volume)} 股</div>
           ${tradeHtml}`
        );
      } else if (this.tooltipEl) {
        this.tooltipEl.style.display = 'none';
      }
    }
  }

  _renderKline(payload) {
    const { ctx, w, h } = setupHiDPI(this.mainCanvas);
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, w, h);

    const allBars = payload.periodBars || [];
    const periodNames = { '1d': '真实日线', '1w': '周线(真实聚合)', '1M': '月线(真实聚合)', '1Y': '年线(真实聚合)' };
    const padL = 66;
    const padR = 24;
    const padT = 36;
    const padB = 26;
    const plotW = w - padL - padR;

    // 顶部信息栏
    ctx.fillStyle = '#94a3b8';
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(
      `${payload.stockMeta.name} (${payload.stockMeta.symbol})  |  ${periodNames[this.klinePeriod] || this.klinePeriod}  |  ${payload.adjustType}  |  截至 ${payload.currentTimestamp}（未来K线严格隐藏）  |  来源：${payload.source}`,
      padL,
      20
    );

    if (allBars.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'center';
      ctx.fillText('截至当前时间暂无可展示的历史 K 线', w / 2, h / 2);
      ctx.textAlign = 'left';
      return;
    }

    // 纯因果全量计算 MA / MACD（仅基于已截断的 allBars）
    const maData = this.showMA ? computeMA(allBars, [5, 10, 20, 60]) : null;
    const macdData = this.showMACD ? computeMACD(allBars) : null;

    // 窗口切片
    this._totalBarsCount = allBars.length;
    const count = Math.min(this.visibleCount, allBars.length);
    const maxOffset = Math.max(0, allBars.length - count);
    this.panOffset = Math.min(this.panOffset, maxOffset);
    const endIdx = allBars.length - this.panOffset;
    const startIdx = Math.max(0, endIdx - count);
    const slice = allBars.slice(startIdx, endIdx);

    if (this.onViewportChange && slice.length > 0) {
      this.onViewportChange({
        totalBars: allBars.length,
        visibleBars: slice.length,
        maxOffset,
        panOffset: this.panOffset,
        scrollRatio: maxOffset > 0 ? 1 - this.panOffset / maxOffset : 1,
        startDate: slice[0].periodKey || slice[0].date,
        endDate: slice[slice.length - 1].periodKey || slice[slice.length - 1].date,
      });
    }

    const availH = h - padT - padB;
    const macdH = this.showMACD ? Math.floor(availH * 0.22) : 0;
    const volH = Math.floor(availH * 0.18);
    const gap = 12;
    const priceH = availH - volH - (this.showMACD ? macdH + gap : 0) - gap;

    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 1;
    for (let i = 0; i < slice.length; i++) {
      const b = slice[i];
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
      if (b.volume > maxVol) maxVol = b.volume;
      if (maData) {
        const gi = startIdx + i;
        for (const p of [5, 10, 20, 60]) {
          const v = maData[p][gi];
          if (v !== null) {
            if (v < minP) minP = v;
            if (v > maxP) maxP = v;
          }
        }
      }
    }
    const span = Math.max(0.05, maxP - minP);
    minP -= span * 0.08;
    maxP += span * 0.08;

    const yOfPrice = (p) => padT + ((maxP - p) / (maxP - minP)) * priceH;
    const stepX = plotW / Math.max(1, slice.length);
    const xOfIdx = (i) => padL + (i + 0.5) * stepX;

    // 网格与价格轴
    ctx.strokeStyle = COLORS.grid;
    ctx.lineWidth = 1;
    for (let r = 0; r <= 4; r++) {
      const y = padT + (r / 4) * priceH;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
      ctx.stroke();

      const val = maxP - (r / 4) * (maxP - minP);
      ctx.fillStyle = COLORS.axisText;
      ctx.font = '11px monospace';
      ctx.textAlign = 'right';
      ctx.fillText(fmtNum(val, 2), padL - 6, y + 4);
    }
    ctx.textAlign = 'left';

    // 绘制蜡烛图与成交量
    const barW = Math.max(2, Math.min(18, stepX * 0.68));
    const volTop = padT + priceH + gap;

    for (let i = 0; i < slice.length; i++) {
      const b = slice[i];
      const x = xOfIdx(i);
      const color = b.close > b.open ? COLORS.up : b.close < b.open ? COLORS.down : COLORS.flat;

      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x, yOfPrice(b.high));
      ctx.lineTo(x, yOfPrice(b.low));
      ctx.stroke();

      const yO = yOfPrice(b.open);
      const yC = yOfPrice(b.close);
      ctx.fillStyle = color;
      ctx.fillRect(x - barW / 2, Math.min(yO, yC), barW, Math.max(1.5, Math.abs(yC - yO)));

      // 成交量
      const vh = (b.volume / maxVol) * volH;
      ctx.fillStyle = b.close >= b.open ? 'rgba(239, 68, 68, 0.55)' : 'rgba(34, 197, 94, 0.55)';
      ctx.fillRect(x - barW / 2, volTop + volH - vh, barW, vh);
    }

    // 绘制 MA 均线
    if (maData) {
      const maColors = { 5: COLORS.ma5, 10: COLORS.ma10, 20: COLORS.ma20, 60: COLORS.ma60 };
      for (const p of [5, 10, 20, 60]) {
        ctx.strokeStyle = maColors[p];
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        let started = false;
        for (let i = 0; i < slice.length; i++) {
          const val = maData[p][startIdx + i];
          if (val === null) continue;
          const x = xOfIdx(i);
          const y = yOfPrice(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
        ctx.stroke();
      }
    }

    // 绘制买卖点 B / S 标记
    const trades = payload.trades || [];
    for (const tr of trades) {
      const idx = slice.findIndex((b) => {
        if (this.klinePeriod === '1d') return b.date === tr.date;
        if (this.klinePeriod === '1Y') return b.periodKey === tr.date.slice(0, 4);
        if (this.klinePeriod === '1M') return b.periodKey === tr.date.slice(0, 7);
        return tr.date >= (b.startDate || b.date) && tr.date <= b.date;
      });
      if (idx < 0) continue;
      const b = slice[idx];
      const x = xOfIdx(idx);
      const isBuy = tr.side === 'BUY';
      const y = isBuy ? Math.min(padT + priceH - 8, yOfPrice(b.low) + 14) : Math.max(padT + 14, yOfPrice(b.high) - 14);
      this._drawTradeBadge(ctx, x, y, isBuy ? 'B' : 'S', isBuy ? COLORS.buyMarker : COLORS.sellMarker);
    }

    // 绘制 MACD 副图
    if (this.showMACD && macdData) {
      const macdTop = volTop + volH + gap;
      let maxAbs = 0.01;
      for (let i = 0; i < slice.length; i++) {
        const gi = startIdx + i;
        maxAbs = Math.max(
          maxAbs,
          Math.abs(macdData.dif[gi] || 0),
          Math.abs(macdData.dea[gi] || 0),
          Math.abs(macdData.hist[gi] || 0)
        );
      }
      const zeroY = macdTop + macdH / 2;
      const yOfMacd = (v) => zeroY - (v / (maxAbs * 1.15)) * (macdH / 2);

      ctx.strokeStyle = COLORS.grid;
      ctx.beginPath();
      ctx.moveTo(padL, zeroY);
      ctx.lineTo(padL + plotW, zeroY);
      ctx.stroke();

      ctx.fillStyle = COLORS.axisText;
      ctx.font = '10px monospace';
      ctx.fillText('MACD(12,26,9)', padL + 4, macdTop + 10);

      for (let i = 0; i < slice.length; i++) {
        const gi = startIdx + i;
        const hist = macdData.hist[gi] || 0;
        const x = xOfIdx(i);
        const y = yOfMacd(hist);
        ctx.fillStyle = hist >= 0 ? 'rgba(239,68,68,0.65)' : 'rgba(34,197,94,0.65)';
        ctx.fillRect(x - Math.max(1, barW / 3), Math.min(zeroY, y), Math.max(2, (barW * 2) / 3), Math.abs(y - zeroY));
      }

      for (const [series, color] of [
        [macdData.dif, COLORS.dif],
        [macdData.dea, COLORS.dea],
      ]) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        for (let i = 0; i < slice.length; i++) {
          const val = series[startIdx + i] || 0;
          const x = xOfIdx(i);
          const y = yOfMacd(val);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
    }

    // X 轴日期标签
    ctx.fillStyle = COLORS.axisText;
    ctx.font = '11px monospace';
    ctx.textAlign = 'center';
    const tickCount = Math.min(6, slice.length);
    for (let t = 0; t < tickCount; t++) {
      const idx = Math.floor((t / Math.max(1, tickCount - 1)) * (slice.length - 1));
      const b = slice[idx];
      const lbl = this.klinePeriod === '1Y' ? b.periodKey : this.klinePeriod === '1M' ? b.periodKey : b.date;
      ctx.fillText(lbl, xOfIdx(idx), h - 8);
    }
    ctx.textAlign = 'left';

    // 十字光标与浮窗
    if (this.hoverX !== null && this.hoverX >= padL && this.hoverX <= padL + plotW) {
      const idx = Math.floor(((this.hoverX - padL) / plotW) * slice.length);
      if (idx >= 0 && idx < slice.length) {
        const b = slice[idx];
        const gi = startIdx + idx;
        this._drawCrosshair(ctx, xOfIdx(idx), this.hoverY, padL, padT, plotW, availH);
        const chg = b.open ? (((b.close - b.open) / b.open) * 100).toFixed(2) : '--';
        const maLine = maData
          ? `<div>MA5:${fmtNum(maData[5][gi])} MA10:${fmtNum(maData[10][gi])} MA20:${fmtNum(maData[20][gi])}</div>`
          : '';
        const macdLine = macdData
          ? `<div>DIF:${fmtNum(macdData.dif[gi], 3)} DEA:${fmtNum(macdData.dea[gi], 3)}</div>`
          : '';
        this._showTooltip(
          `<div><strong>${b.periodKey || b.date}</strong> ${b.isPartial ? '(进行中)' : ''}</div>
           <div>开: ${fmtNum(b.open)}  高: ${fmtNum(b.high)}</div>
           <div>低: ${fmtNum(b.low)}  收: ${fmtNum(b.close)} (实体 ${chg}%)</div>
           <div>成交量: ${fmtVol(b.volume)} 股</div>
           ${maLine}${macdLine}`
        );
      }
    }
  }

  _renderIndexMini(indexBars, indexMeta, currentDate, dayPhase) {
    const { ctx, w, h } = setupHiDPI(this.indexCanvas);
    ctx.fillStyle = COLORS.panelBg;
    ctx.fillRect(0, 0, w, h);

    const title = indexMeta ? `${indexMeta.name} (${indexMeta.symbol})` : '上证指数 (000001.SH)';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px system-ui, sans-serif';
    ctx.fillText(`${title} 日线参考（${dayPhase === 'day_end' ? `含 ${currentDate}` : '盘中不含当日收盘，防剧透'}）`, 8, 15);

    const slice = (indexBars || []).slice(-60);
    if (slice.length < 2) {
      ctx.fillStyle = '#64748b';
      ctx.fillText('暂无大盘日线缓存', 8, h / 2);
      return;
    }

    const padL = 48;
    const padR = 12;
    const padT = 24;
    const padB = 18;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    let minP = Infinity;
    let maxP = -Infinity;
    for (const b of slice) {
      if (b.low < minP) minP = b.low;
      if (b.high > maxP) maxP = b.high;
    }
    const span = Math.max(1, maxP - minP);
    minP -= span * 0.08;
    maxP += span * 0.08;

    const xOf = (i) => padL + (i / (slice.length - 1)) * plotW;
    const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * plotH;

    // 收盘折线 + 面积填充
    ctx.strokeStyle = COLORS.benchmark;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < slice.length; i++) {
      const x = xOf(i);
      const y = yOf(slice[i].close);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    const last = slice[slice.length - 1];
    const prev = slice[slice.length - 2];
    const pct = prev ? (((last.close - prev.close) / prev.close) * 100).toFixed(2) : '0.00';
    ctx.fillStyle = Number(pct) >= 0 ? COLORS.up : COLORS.down;
    ctx.font = 'bold 11px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${last.close.toFixed(2)} (${Number(pct) >= 0 ? '+' : ''}${pct}%)`, w - 8, 15);

    ctx.fillStyle = COLORS.axisText;
    ctx.font = '10px monospace';
    ctx.fillText(maxP.toFixed(0), padL - 4, padT + 8);
    ctx.fillText(minP.toFixed(0), padL - 4, padT + plotH);
    ctx.textAlign = 'left';
  }

  _drawTradeBadge(ctx, x, y, text, color) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0b0f14';
    ctx.font = 'bold 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  _drawCrosshair(ctx, x, y, padL, padT, plotW, plotH) {
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.strokeStyle = COLORS.crosshair;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, padT);
    ctx.lineTo(x, padT + plotH);
    if (y !== null && y >= padT && y <= padT + plotH) {
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + plotW, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  _showTooltip(html) {
    if (!this.tooltipEl) return;
    this.tooltipEl.innerHTML = html;
    this.tooltipEl.style.display = 'block';
  }
}

/**
 * 绘制资金曲线（含个股买入持有基准对比 & 买卖点标记）。
 */
export function renderEquityCurveCanvas(canvas, equityCurve, trades = []) {
  const { ctx, w, h } = setupHiDPI(canvas);
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, w, h);

  if (!equityCurve || equityCurve.length === 0) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('完成至少 1 个交易日后生成资金曲线', w / 2, h / 2);
    ctx.textAlign = 'left';
    return;
  }

  const padL = 56;
  const padR = 20;
  const padT = 26;
  const padB = 26;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const baseStock = equityCurve[0].stockClose || 1;
  const myReturns = equityCurve.map((p) => p.returnPct);
  const stockReturns = equityCurve.map((p) => Number((((p.stockClose - baseStock) / baseStock) * 100).toFixed(2)));

  let minR = Math.min(0, ...myReturns, ...stockReturns);
  let maxR = Math.max(0, ...myReturns, ...stockReturns);
  const span = Math.max(2, maxR - minR);
  minR -= span * 0.12;
  maxR += span * 0.12;

  const xOf = (i) => padL + (equityCurve.length === 1 ? plotW / 2 : (i / (equityCurve.length - 1)) * plotW);
  const yOf = (r) => padT + ((maxR - r) / (maxR - minR)) * plotH;

  // 零轴与网格
  ctx.strokeStyle = COLORS.grid;
  for (let i = 0; i <= 4; i++) {
    const y = padT + (i / 4) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    const val = maxR - (i / 4) * (maxR - minR);
    ctx.fillStyle = COLORS.axisText;
    ctx.font = '11px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`${val >= 0 ? '+' : ''}${val.toFixed(1)}%`, padL - 6, y + 4);
  }
  ctx.textAlign = 'left';

  // 基准（个股买入持有）
  ctx.strokeStyle = COLORS.benchmark;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  for (let i = 0; i < stockReturns.length; i++) {
    const x = xOf(i);
    const y = yOf(stockReturns[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // 玩家资金曲线
  ctx.strokeStyle = COLORS.equity;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  for (let i = 0; i < myReturns.length; i++) {
    const x = xOf(i);
    const y = yOf(myReturns[i]);
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();

  // 资金曲线上的买卖点标记
  for (const tr of trades) {
    const idx = equityCurve.findIndex((p) => p.date === tr.date);
    if (idx < 0) continue;
    const x = xOf(idx);
    const y = yOf(myReturns[idx]);
    ctx.fillStyle = tr.side === 'BUY' ? COLORS.buyMarker : COLORS.sellMarker;
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fill();
  }

  // 图例
  ctx.font = '11px sans-serif';
  ctx.fillStyle = COLORS.equity;
  ctx.fillText('● 我的收益率', padL + 4, 16);
  ctx.fillStyle = COLORS.benchmark;
  ctx.fillText('● 个股同期涨跌幅', padL + 100, 16);
  ctx.fillStyle = COLORS.buyMarker;
  ctx.fillText('● 买点', padL + 220, 16);
  ctx.fillStyle = COLORS.sellMarker;
  ctx.fillText('● 卖点', padL + 266, 16);

  // 首尾日期
  ctx.fillStyle = COLORS.axisText;
  ctx.font = '10px monospace';
  ctx.fillText(equityCurve[0].date, padL, h - 8);
  ctx.textAlign = 'right';
  ctx.fillText(equityCurve[equityCurve.length - 1].date, padL + plotW, h - 8);
  ctx.textAlign = 'left';
}
