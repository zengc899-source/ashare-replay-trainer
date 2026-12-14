/**
 * 模拟交易引擎模块 (simTrading.js)
 * 职责：
 * 1. 纯模拟 A 股交易：自定义初始本金（默认 10 万元）、全仓/半仓/三分之一仓/自定义仓位；
 * 2. 严格规则：T+1、100股(科创板200股)起买、禁止回到过去补单；
 * 3. 真实成交限制：集合竞价与非交易时段拦截、停牌拦截、涨跌停板封板不可成交、流动性不足限制、区间成交+滑点（绝不按极端最高/最低点成交）；
 * 4. 费用计算：佣金（万2.5最低5元）、卖出印花税（千0.5）、过户费（万0.1）；
 * 5. 资产统计：持仓成本、可用资金、持仓市值、总资产、总盈亏、收益率、最大回撤与资金曲线。
 */

export class SimTradingEngine {
  constructor(stockMeta, options = {}) {
    this.stockMeta = stockMeta;
    this.initialCapital = Number(options.initialCapital || 100000);
    this.commissionRate = Number(options.commissionRate ?? 0.00025); // 万2.5
    this.minCommission = Number(options.minCommission ?? 5); // 最低5元
    this.stampDutyRate = Number(options.stampDutyRate ?? 0.0005); // 卖出千0.5
    this.transferFeeRate = Number(options.transferFeeRate ?? 0.00001); // 万0.1
    this.baseSlippageBps = Number(options.baseSlippageBps ?? 5); // 基础滑点 5 bps (0.05%)

    this.cash = this.initialCapital;
    this.totalShares = 0;
    this.availableShares = 0; // T+1 可卖股数
    this.avgCost = 0; // 含买入手续费的持仓成本
    this.totalFeesPaid = 0;
    this.realizedPnl = 0;

    this.trades = []; // 所有成交明细
    this.equityCurve = []; // [{ date, timestamp, equity, stockClose, benchmarkClose, drawdownPct }]
    this.dailySummaries = []; // 每日收盘快照
    this.peakEquity = this.initialCapital;
    this.maxDrawdownPct = 0;
    this._lastTradingDate = null;
  }

  /**
   * 进入新交易日时解锁 T+1 持仓。
   */
  onNewTradingDay(date) {
    if (this._lastTradingDate && date > this._lastTradingDate) {
      this.availableShares = this.totalShares;
    }
    this._lastTradingDate = date;
  }

  /**
   * 计算当日涨跌停价（按 A 股四舍五入至分）。
   */
  getPriceLimits(prevClose) {
    if (!prevClose || prevClose <= 0) return { limitUp: null, limitDown: null };
    const pct = this.stockMeta.limitPct || 0.10;
    return {
      limitUp: Number((prevClose * (1 + pct)).toFixed(2)),
      limitDown: Number((prevClose * (1 - pct)).toFixed(2)),
    };
  }

  /**
   * 检查当前时刻是否允许模拟连续竞价成交。
   */
  validateExecutionContext({ side, playbackState, currentBar, currentDailyBar, prevDailyBar }) {
    if (!playbackState.isAtFrontier) {
      return {
        ok: false,
        reason: '当前处于回看历史状态，严禁回到过去补单！请点击「回到最新进度」后再下单。',
      };
    }

    if (playbackState.dayPhase === 'pre_market') {
      return {
        ok: false,
        reason: '当前为盘前 / 集合竞价阶段（09:15-09:25），请点击播放进入连续竞价时段后再下单。',
      };
    }

    // 日线复盘模式（早期历史日期无本地 5 分钟分时）：允许在当日日线揭晓后按真实日线收盘区间+滑点模拟成交，绝不伪造分时
    const isDailyFallbackMode = !playbackState.hasIntraday && playbackState.dayPhase === 'day_end' && Boolean(currentDailyBar);

    if (playbackState.dayPhase === 'day_end' && !isDailyFallbackMode) {
      return {
        ok: false,
        reason: '当日已收盘（15:00 后非交易时段），无法下单，请点击「进入第二天」。',
      };
    }

    const effectiveBar = currentBar || (isDailyFallbackMode ? { ...currentDailyBar, time: '15:00(日线)' } : null);

    if (!effectiveBar) {
      return {
        ok: false,
        reason: '当前时段无真实分时 K 线数据（不提供假线成交），请点击「前进」揭晓当日日线后再按日线模拟下单，或选择 2026-07-06 之后的完整分时区间。',
      };
    }

    const t = effectiveBar.time || '';
    if (t > '11:30' && t < '13:00') {
      return {
        ok: false,
        reason: `当前时间 ${t} 属于午间休市（非交易时段），无法成交。`,
      };
    }

    if (currentDailyBar && currentDailyBar.tradestatus === 0) {
      return {
        ok: false,
        reason: '该股当日停牌，无法进行买入或卖出操作。',
      };
    }

    if (!effectiveBar.volume || effectiveBar.volume <= 0) {
      return {
        ok: false,
        reason: `当前 K 线（${t}）成交量为 0（临时停牌或无流动性），无法成交。`,
      };
    }

    const prevClose = currentDailyBar?.preclose || prevDailyBar?.close || null;
    const { limitUp, limitDown } = this.getPriceLimits(prevClose);

    if (side === 'BUY' && limitUp !== null) {
      const sealedUp = effectiveBar.low >= limitUp - 0.005 || (effectiveBar.close >= limitUp - 0.005 && effectiveBar.high - effectiveBar.low < 0.005);
      if (sealedUp) {
        return {
          ok: false,
          reason: `当前封死涨停板（涨停价 ¥${limitUp.toFixed(2)}），买盘排队无法成交。`,
        };
      }
    }

    if (side === 'SELL' && limitDown !== null) {
      const sealedDown = effectiveBar.high <= limitDown + 0.005 || (effectiveBar.close <= limitDown + 0.005 && effectiveBar.high - effectiveBar.low < 0.005);
      if (sealedDown) {
        return {
          ok: false,
          reason: `当前封死跌停板（跌停价 ¥${limitDown.toFixed(2)}），卖盘积压无法成交。`,
        };
      }
    }

    return { ok: true, limitUp, limitDown, effectiveBar, isDailyFallbackMode };
  }

  /**
   * 在当前真实分时 K 线区间 [low, high] 内模拟合理成交价与滑点：
   * 绝不默认按整段最高/最低点成交。
   */
  simulateFillPrice(side, bar, shares) {
    // 使用该根 K 线的典型均价与收盘价加权作为基准，而非有利极值
    const typical = (bar.open + bar.high + bar.low + bar.close) / 4;
    const refPrice = (typical + bar.close) / 2;

    // 流动性冲击滑点：订单量占当根 K 线成交量比例越高，滑点越大
    const participation = bar.volume > 0 ? shares / bar.volume : 0;
    const impactBps = participation > 0.02 ? Math.min(35, (participation - 0.02) * 300) : 0;
    const totalSlippageBps = this.baseSlippageBps + impactBps;
    const slipFactor = totalSlippageBps / 10000;

    let rawFill = side === 'BUY' ? refPrice * (1 + slipFactor) : refPrice * (1 - slipFactor);
    // 严格约束在真实 K 线 [low, high] 可成交区间内
    const fillPrice = Number(Math.max(bar.low, Math.min(bar.high, rawFill)).toFixed(3));
    return {
      fillPrice,
      slippageBps: Number(totalSlippageBps.toFixed(1)),
      participationPct: Number((participation * 100).toFixed(2)),
    };
  }

  calculateFees(side, amount) {
    const commission = Math.max(this.minCommission, Number((amount * this.commissionRate).toFixed(2)));
    const stampDuty = side === 'SELL' ? Number((amount * this.stampDutyRate).toFixed(2)) : 0;
    const transferFee = Number((amount * this.transferFeeRate).toFixed(2));
    return {
      commission,
      stampDuty,
      transferFee,
      totalFee: Number((commission + stampDuty + transferFee).toFixed(2)),
    };
  }

  /**
   * 计算指定仓位比例对应的最大可买股数（符合 100 股/科创板 200 股整数倍与费用预留）。
   */
  computeBuySharesByFraction(fraction, refPrice) {
    if (!refPrice || refPrice <= 0 || fraction <= 0) return 0;
    const lot = this.stockMeta.lotSize || 100;
    const budget = this.cash * Math.min(1, fraction);
    // 预留约 0.15% 滑点+手续费缓冲
    const estPrice = refPrice * 1.0015;
    let rawShares = Math.floor(budget / estPrice / lot) * lot;
    while (rawShares >= lot) {
      const amt = rawShares * estPrice;
      const fees = this.calculateFees('BUY', amt);
      if (amt + fees.totalFee <= this.cash + 0.01) break;
      rawShares -= lot;
    }
    return Math.max(0, rawShares);
  }

  computeSellSharesByFraction(fraction) {
    if (this.availableShares <= 0 || fraction <= 0) return 0;
    if (fraction >= 0.999) return this.availableShares;
    const lot = 100;
    const target = Math.floor((this.availableShares * fraction) / lot) * lot;
    return target > 0 ? Math.min(target, this.availableShares) : this.availableShares;
  }

  /**
   * 执行模拟买入或卖出。
   */
  executeOrder({ side, shares, playbackState, currentBar, currentDailyBar, prevDailyBar, frequencyLabel }) {
    const check = this.validateExecutionContext({
      side,
      playbackState,
      currentBar,
      currentDailyBar,
      prevDailyBar,
    });
    if (!check.ok) return { ok: false, error: check.reason };

    const qty = Math.floor(Number(shares));
    if (!qty || qty <= 0) {
      return { ok: false, error: '下单股数必须大于 0。' };
    }

    const lot = this.stockMeta.lotSize || 100;
    if (side === 'BUY') {
      if (qty < lot || qty % 100 !== 0) {
        return { ok: false, error: `${this.stockMeta.board}买入须至少 ${lot} 股，且为 100 股整数倍。` };
      }
    } else {
      if (this.availableShares <= 0) {
        return {
          ok: false,
          error: this.totalShares > 0
            ? `A股实行 T+1 交易制度：今日买入的 ${this.totalShares} 股需下一交易日方可卖出。`
            : '当前无可卖持仓。',
        };
      }
      if (qty > this.availableShares) {
        return { ok: false, error: `卖出股数超过可卖数量（当前可卖 ${this.availableShares} 股）。` };
      }
    }

    const execBar = check.effectiveBar || currentBar;
    const execFreqLabel = check.isDailyFallbackMode ? '真实日线（无分时）' : frequencyLabel;

    // 流动性上限检查：单笔成交不得超过该根真实 K 线成交量的 10%
    const maxLiquidityShares = Math.max(lot, Math.floor((execBar.volume || 0) * 0.1));
    if (qty > maxLiquidityShares) {
      return {
        ok: false,
        error: `流动性不足：当前${execFreqLabel}成交量为 ${Math.round(execBar.volume)} 股，单笔最大可成交上限为 10%（约 ${maxLiquidityShares} 股）。`,
      };
    }

    const { fillPrice, slippageBps, participationPct } = this.simulateFillPrice(side, execBar, qty);
    const amount = Number((fillPrice * qty).toFixed(2));
    const fees = this.calculateFees(side, amount);

    if (side === 'BUY') {
      const totalCost = Number((amount + fees.totalFee).toFixed(2));
      if (totalCost > this.cash + 0.01) {
        return {
          ok: false,
          error: `可用资金不足：需 ¥${totalCost.toFixed(2)}（含费用 ¥${fees.totalFee.toFixed(2)}），当前可用 ¥${this.cash.toFixed(2)}。`,
        };
      }
      const prevCostTotal = this.avgCost * this.totalShares;
      this.cash = Number((this.cash - totalCost).toFixed(2));
      this.totalShares += qty;
      this.avgCost = Number(((prevCostTotal + totalCost) / this.totalShares).toFixed(4));
      this.totalFeesPaid = Number((this.totalFeesPaid + fees.totalFee).toFixed(2));

      const trade = {
        id: `T${this.trades.length + 1}`,
        side: 'BUY',
        date: playbackState.currentDate,
        time: execBar.time,
        timestamp: `${playbackState.currentDate} ${execBar.time}`,
        price: fillPrice,
        barRange: [execBar.low, execBar.high],
        frequencyLabel: execFreqLabel,
        shares: qty,
        amount,
        ...fees,
        slippageBps,
        participationPct,
        realizedPnl: null,
        avgCostAfter: this.avgCost,
        cashAfter: this.cash,
      };
      this.trades.push(trade);
      return { ok: true, trade };
    } else {
      const netProceeds = Number((amount - fees.totalFee).toFixed(2));
      const costBasis = this.avgCost * qty;
      const tradePnl = Number((netProceeds - costBasis).toFixed(2));
      const tradePnlPct = costBasis > 0 ? Number(((tradePnl / costBasis) * 100).toFixed(2)) : 0;

      this.cash = Number((this.cash + netProceeds).toFixed(2));
      this.totalShares -= qty;
      this.availableShares -= qty;
      if (this.totalShares === 0) {
        this.avgCost = 0;
      }
      this.realizedPnl = Number((this.realizedPnl + tradePnl).toFixed(2));
      this.totalFeesPaid = Number((this.totalFeesPaid + fees.totalFee).toFixed(2));

      const trade = {
        id: `T${this.trades.length + 1}`,
        side: 'SELL',
        date: playbackState.currentDate,
        time: execBar.time,
        timestamp: `${playbackState.currentDate} ${execBar.time}`,
        price: fillPrice,
        barRange: [execBar.low, execBar.high],
        frequencyLabel: execFreqLabel,
        shares: qty,
        amount,
        ...fees,
        slippageBps,
        participationPct,
        realizedPnl: tradePnl,
        realizedPnlPct: tradePnlPct,
        avgCostAfter: this.avgCost,
        cashAfter: this.cash,
      };
      this.trades.push(trade);
      return { ok: true, trade };
    }
  }

  /**
   * 按当前最新价计算账户实时估值、总盈亏、收益率与最大回撤。
   */
  getAccountSummary(markPrice) {
    const price = Number(markPrice || 0);
    const marketValue = Number((this.totalShares * price).toFixed(2));
    const totalAssets = Number((this.cash + marketValue).toFixed(2));
    const totalPnl = Number((totalAssets - this.initialCapital).toFixed(2));
    const returnPct = Number(((totalPnl / this.initialCapital) * 100).toFixed(2));
    const unrealizedPnl =
      this.totalShares > 0 && price > 0
        ? Number(((price - this.avgCost) * this.totalShares).toFixed(2))
        : 0;
    const positionRatioPct = totalAssets > 0 ? Number(((marketValue / totalAssets) * 100).toFixed(1)) : 0;

    if (totalAssets > this.peakEquity) {
      this.peakEquity = totalAssets;
    }
    const currentDrawdownPct =
      this.peakEquity > 0 ? Number((((this.peakEquity - totalAssets) / this.peakEquity) * 100).toFixed(2)) : 0;
    if (currentDrawdownPct > this.maxDrawdownPct) {
      this.maxDrawdownPct = currentDrawdownPct;
    }

    return {
      initialCapital: this.initialCapital,
      cash: this.cash,
      totalShares: this.totalShares,
      availableShares: this.availableShares,
      frozenShares: this.totalShares - this.availableShares,
      avgCost: this.avgCost,
      markPrice: price,
      marketValue,
      totalAssets,
      totalPnl,
      returnPct,
      realizedPnl: this.realizedPnl,
      unrealizedPnl,
      totalFeesPaid: this.totalFeesPaid,
      positionRatioPct,
      currentDrawdownPct,
      maxDrawdownPct: this.maxDrawdownPct,
    };
  }

  /**
   * 在每个交易日收盘时记录资金曲线与当日阶段总结。
   */
  recordDayEnd(date, stockClose, benchmarkClose = null) {
    const existingIdx = this.equityCurve.findIndex((p) => p.date === date);
    const summary = this.getAccountSummary(stockClose);
    const prevAssets =
      this.dailySummaries.length > 0
        ? this.dailySummaries[this.dailySummaries.length - 1].totalAssets
        : this.initialCapital;
    const dayPnl = Number((summary.totalAssets - prevAssets).toFixed(2));
    const dayReturnPct = prevAssets > 0 ? Number(((dayPnl / prevAssets) * 100).toFixed(2)) : 0;

    const point = {
      date,
      equity: summary.totalAssets,
      returnPct: summary.returnPct,
      stockClose,
      benchmarkClose,
      drawdownPct: summary.currentDrawdownPct,
    };

    const dayTrades = this.trades.filter((t) => t.date === date);
    const dayRecord = {
      date,
      stockClose,
      totalAssets: summary.totalAssets,
      dayPnl,
      dayReturnPct,
      totalPnl: summary.totalPnl,
      returnPct: summary.returnPct,
      maxDrawdownPct: summary.maxDrawdownPct,
      tradesCount: dayTrades.length,
      positionRatioPct: summary.positionRatioPct,
    };

    if (existingIdx >= 0) {
      this.equityCurve[existingIdx] = point;
      const sumIdx = this.dailySummaries.findIndex((d) => d.date === date);
      if (sumIdx >= 0) this.dailySummaries[sumIdx] = dayRecord;
    } else {
      this.equityCurve.push(point);
      this.dailySummaries.push(dayRecord);
    }

    return dayRecord;
  }

  /**
   * 计算最终结算统计：胜率、盈亏比、交易次数、最大回撤、基准对比。
   */
  getSettlementStats(finalPrice, startStockPrice) {
    const summary = this.getAccountSummary(finalPrice);
    const sellTrades = this.trades.filter((t) => t.side === 'SELL');
    const winTrades = sellTrades.filter((t) => (t.realizedPnl || 0) > 0);
    const loseTrades = sellTrades.filter((t) => (t.realizedPnl || 0) <= 0);
    const winRatePct = sellTrades.length > 0 ? Number(((winTrades.length / sellTrades.length) * 100).toFixed(1)) : 0;

    const avgWin =
      winTrades.length > 0
        ? winTrades.reduce((acc, t) => acc + t.realizedPnl, 0) / winTrades.length
        : 0;
    const avgLoss =
      loseTrades.length > 0
        ? Math.abs(loseTrades.reduce((acc, t) => acc + t.realizedPnl, 0) / loseTrades.length)
        : 0;
    const profitLossRatio = avgLoss > 0 ? Number((avgWin / avgLoss).toFixed(2)) : avgWin > 0 ? 99.9 : 0;

    const buyAndHoldPct =
      startStockPrice > 0 ? Number((((finalPrice - startStockPrice) / startStockPrice) * 100).toFixed(2)) : 0;
    const excessReturnPct = Number((summary.returnPct - buyAndHoldPct).toFixed(2));

    return {
      ...summary,
      totalTradesCount: this.trades.length,
      buyCount: this.trades.filter((t) => t.side === 'BUY').length,
      sellCount: sellTrades.length,
      winCount: winTrades.length,
      loseCount: loseTrades.length,
      winRatePct,
      profitLossRatio,
      buyAndHoldPct,
      excessReturnPct,
      equityCurve: this.equityCurve,
      dailySummaries: this.dailySummaries,
      trades: this.trades,
    };
  }
}
