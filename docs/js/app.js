/**
 * 主应用控制器 (app.js)
 * 串联：行情数据、播放控制、K线视图、事件系统、模拟交易、结算复盘与 UI 模块。
 */

import {
  aggregatePeriodBars,
  fetchEventsData,
  fetchIndexData,
  fetchIntradayRangeOnline,
  fetchStockData,
  fetchStockList,
  getVisibleDailyBars,
  getVisibleIndexBars,
  refreshSymbolOnline,
} from './marketData.js';
import { PlaybackController } from './playback.js';
import { EventSystem } from './eventSystem.js';
import { SimTradingEngine } from './simTrading.js';
import { ChartViewController } from './chartView.js';
import { renderDayEndModalContent, renderFullSettlementModal } from './settlement.js';
import { closeModal, openModal, renderEventFeed, renderStockLobbyGrid, renderTradesMiniLog, showToast } from './ui.js';

const appState = {
  stocksList: [],
  indicesList: [],
  selectedCode: null,
  stockData: null,
  indexData: null,
  playback: null,
  events: null,
  trading: null,
  chart: null,
  orderSide: 'BUY',
  startStockPrice: 0,
};

const $ = (id) => document.getElementById(id);

async function init() {
  bindStaticEvents();
  await loadLobby();
}

async function loadLobby() {
  try {
    const data = await fetchStockList();
    appState.stocksList = data.stocks || [];
    appState.indicesList = data.indices || [];

    // 默认选中第一只已有缓存的股票
    if (!appState.selectedCode) {
      const cachedOne = appState.stocksList.find((s) => s.cached);
      appState.selectedCode = cachedOne ? cachedOne.code : appState.stocksList[0]?.code || null;
    }

    renderLobby();
  } catch (err) {
    showToast(`加载股票池失败：${err.message}`, 'error', 5000);
  }
}

function renderLobby() {
  const grid = $('stockLobbyGrid');
  renderStockLobbyGrid(
    grid,
    appState.stocksList,
    appState.selectedCode,
    (code) => {
      appState.selectedCode = code;
      renderLobby();
    },
    async (code, btn) => {
      btn.disabled = true;
      btn.textContent = '更新中...';
      showToast(`正在从 BaoStock 联网增量更新 ${code}（通常 2~5 秒完成）...`, 'info', 4000);
      try {
        const res = await refreshSymbolOnline(code, 'stock');
        const warnMsg = res.warnings && res.warnings.length ? `（提示：${res.warnings[0]}）` : '';
        showToast(`已完成 ${code} 更新：日线 ${res.dailyCount} 条，真实5分钟K线 ${res.intradayDaysCount} 天${warnMsg}`, 'success', 5500);
        await loadLobby();
      } catch (err) {
        showToast(`联网更新失败：${err.message}`, 'error', 6500);
        btn.disabled = false;
        btn.textContent = '↻ 联网更新';
      }
    }
  );

  const sel = appState.stocksList.find((s) => s.code === appState.selectedCode);
  const infoEl = $('selectedStockPreview');
  if (sel) {
    infoEl.innerHTML = `已选择明牌标的：<strong>${sel.name} (${sel.symbol})</strong> · ${sel.board} (±${Math.round(sel.limitPct * 100)}%) · ${
      sel.cached ? `本地已缓存 ${sel.dailyCount} 条日线 / ${sel.intradayDaysCount} 天真实5分钟K线` : '⚠️ 尚未缓存本地数据'
    }`;
  }
}

async function startTrainingSession() {
  const code = appState.selectedCode;
  if (!code) {
    showToast('请先选择一只股票', 'warning');
    return;
  }

  const capital = Math.max(10000, Number($('inputInitialCapital').value) || 100000);
  const daysLen = Number($('selectSessionDays').value) || 20;
  const startMode = $('selectStartMode').value || 'recent_intraday';

  const startBtn = $('btnStartSession');
  startBtn.disabled = true;
  startBtn.textContent = '正在加载真实行情...';

  try {
    const [stockData, eventsRes] = await Promise.all([fetchStockData(code), fetchEventsData(code)]);
    let indexData = null;
    try {
      indexData = await fetchIndexData('sh.000001');
    } catch {
      showToast('上证指数本地缓存缺失，大盘参考区将提示缺失（绝不伪造数据）', 'warning', 4500);
    }

    if (!stockData.daily || stockData.daily.length < 5) {
      throw new Error('该股票有效历史日线数据不足，请先联网更新。');
    }

    // 确定训练起止交易日索引
    const daily = stockData.daily;
    const intradayDates = Object.keys(stockData.intradayByDate || {}).sort();
    let startIdx = Math.max(0, daily.length - daysLen);
    let endIdx = daily.length - 1;

    if (startMode === 'recent_intraday' && intradayDates.length > 0) {
      const firstIntradayIdx = daily.findIndex((d) => d.date === intradayDates[0]);
      const lastIntradayIdx = daily.findIndex((d) => d.date === intradayDates[intradayDates.length - 1]);
      if (firstIntradayIdx >= 0 && lastIntradayIdx >= firstIntradayIdx) {
        const span = Math.min(daysLen, lastIntradayIdx - firstIntradayIdx + 1);
        startIdx = Math.max(firstIntradayIdx, lastIntradayIdx - span + 1);
        endIdx = lastIntradayIdx;
      }
    } else if (startMode === 'history_2024_924') {
      const idx924 = daily.findIndex((d) => d.date >= '2024-09-18');
      if (idx924 >= 0) {
        startIdx = idx924;
        endIdx = Math.min(daily.length - 1, idx924 + daysLen - 1);
      }
    }

    if (appState.playback) appState.playback.destroy();

    appState.stockData = stockData;
    appState.indexData = indexData;
    appState.playback = new PlaybackController(stockData, {
      startDateIndex: startIdx,
      endDateIndex: endIdx,
    });
    appState.events = new EventSystem(eventsRes.events || [], daily[startIdx].date);
    appState.trading = new SimTradingEngine(stockData, { initialCapital: capital });
    appState.trading.onNewTradingDay(daily[startIdx].date);
    appState.startStockPrice = daily[startIdx].preclose || daily[startIdx].open;

    if (!appState.chart) {
      appState.chart = new ChartViewController({
        mainCanvas: $('mainChartCanvas'),
        indexCanvas: $('indexMiniCanvas'),
        tooltipEl: $('chartTooltip'),
      });
    }
    appState.chart.setMode('intraday');

    appState.playback.onChange((pbState, eventType) => {
      onPlaybackUpdate(pbState, eventType);
    });

    // 切换页面到训练主界面
    $('lobbyView').style.display = 'none';
    $('trainerView').style.display = 'flex';

    // 触发初始渲染与开局盘前事件检查
    onPlaybackUpdate(appState.playback.getState(), 'init');
    showToast(`训练开始！明牌标的：${stockData.name} (${stockData.symbol})，未来走势已严格隐藏。`, 'info', 4000);
  } catch (err) {
    showToast(err.message, 'error', 5500);
  } finally {
    startBtn.disabled = false;
    startBtn.textContent = '🚀 开始明牌复盘训练';
  }
}

function getLatestMarkPrice() {
  const pb = appState.playback;
  if (!pb) return 0;
  const bar = pb.getCurrentBar();
  if (bar) return bar.close;
  if (pb.dayPhase === 'day_end') {
    return pb.getCurrentDailyBar()?.close || 0;
  }
  return pb.getPrevDailyBar()?.close || pb.getCurrentDailyBar()?.preclose || 0;
}

function onPlaybackUpdate(pbState, eventType) {
  const stockData = appState.stockData;
  const trading = appState.trading;
  const events = appState.events;
  const pb = appState.playback;

  if (eventType === 'new_day') {
    trading.onNewTradingDay(pbState.currentDate);
    // 保持玩家当前的视图模式（在日/周/月/年 K 线视图下进入第二天仍留在 K 线视图）
  }

  // 检查新触发的利好/利空/传闻事件（严格按时间）
  const curTime = pb.getCurrentBar()?.time || (pbState.dayPhase === 'day_end' ? '15:00' : '09:15');
  const newly = events.consumeNewlyTriggered(pbState.currentDate, curTime, pbState.dayPhase);
  for (const ev of newly) {
    const tType = ev.isRumor ? 'warning' : ev.category === '利好' ? 'success' : ev.category === '利空' ? 'error' : 'info';
    showToast(`【${ev.category} · ${ev.publishTime}】${ev.title}`, tType, 5500);
  }

  // 若当日收盘，记录收盘资产并弹出「进入第二天」弹窗
  if (eventType === 'day_end' || eventType === 'day_end_prompt') {
    const closePrice = pb.getCurrentDailyBar()?.close || getLatestMarkPrice();
    const idxBar = appState.indexData?.daily?.find((d) => d.date === pbState.currentDate);
    const dayRecord = trading.recordDayEnd(pbState.currentDate, closePrice, idxBar?.close || null);
    updateAllViews(pbState);
    openDayEndPrompt(dayRecord, pbState);
    return;
  }

  if (eventType === 'session_finished') {
    openFinalSettlement(true);
    return;
  }

  updateAllViews(pbState);
}

function updateAllViews(pbState) {
  const stockData = appState.stockData;
  const pb = appState.playback;
  const trading = appState.trading;
  const chart = appState.chart;

  const markPrice = getLatestMarkPrice();
  const prevClose = pb.getCurrentDailyBar()?.preclose || pb.getPrevDailyBar()?.close || markPrice;
  const chgPct = prevClose > 0 ? ((markPrice - prevClose) / prevClose) * 100 : 0;
  const limits = trading.getPriceLimits(prevClose);

  // 1. 顶部明牌信息栏
  $('headerStockName').textContent = `${stockData.name} (${stockData.symbol})`;
  $('headerStockBoard').textContent = `${stockData.board} ±${Math.round(stockData.limitPct * 100)}%`;
  $('headerDateClock').textContent = `${pbState.currentDate} ${pbState.timeLabel} · 第 ${pbState.dayNumber}/${pbState.totalDays} 天`;
  $('headerLivePrice').textContent = markPrice > 0 ? `¥${markPrice.toFixed(2)}` : '--';
  $('headerLivePrice').className = `live-price ${chgPct > 0.01 ? 'text-up' : chgPct < -0.01 ? 'text-down' : 'text-flat'}`;
  $('headerLivePct').textContent = `${chgPct >= 0 ? '+' : ''}${chgPct.toFixed(2)}%`;
  $('headerLivePct').className = chgPct > 0.01 ? 'text-up' : chgPct < -0.01 ? 'text-down' : 'text-flat';
  $('headerDataMeta').textContent = `来源：${stockData.source} | ${stockData.adjustType} | ${stockData.intradayLabel}`;

  // 2. 缺失分时数据提示条（绝不补假线）
  const missingBanner = $('missingIntradayBanner');
  if (!pbState.hasIntraday && chart.mode === 'intraday') {
    missingBanner.style.display = 'flex';
  } else {
    missingBanner.style.display = 'none';
  }

  // 3. 视图切换按钮高亮
  $('btnModeIntraday').classList.toggle('active', chart.mode === 'intraday');
  $('btnModeKline').classList.toggle('active', chart.mode === 'kline');
  $('klineSubControls').style.display = chart.mode === 'kline' ? 'flex' : 'none';
  $('btnCloseIntraday').style.display = chart.mode === 'intraday' ? 'inline-flex' : 'none';

  // 4. 播放控件状态
  $('btnPlayPause').textContent = pbState.isPlaying ? '⏸ 暂停' : '▶ 播放';
  document.querySelectorAll('[data-speed]').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.speed) === pbState.speed);
  });
  const slider = $('dayProgressSlider');
  slider.max = Math.max(1, pbState.totalIntradayBars);
  slider.value = pbState.dayPhase === 'pre_market' ? 0 : pbState.dayPhase === 'day_end' ? pbState.totalIntradayBars : pbState.intradayIndex + 1;
  slider.disabled = !pbState.hasIntraday;
  $('dayProgressLabel').textContent = `${pbState.progressPct}%`;

  $('btnJumpFrontier').style.display = pbState.isAtFrontier ? 'none' : 'inline-flex';
  $('btnQuickNextDay').style.display = pbState.dayPhase === 'day_end' ? 'inline-flex' : 'none';

  // 5. 图表数据严格按当前时间截断并渲染
  const visibleIntradayBars = pb.getVisibleIntradayBars();
  const visibleDailyBars = getVisibleDailyBars(stockData, pbState.currentDate, pbState.dayPhase, visibleIntradayBars);
  const periodBars = aggregatePeriodBars(visibleDailyBars, chart.klinePeriod);
  const visibleIndexBars = getVisibleIndexBars(appState.indexData, pbState.currentDate, pbState.dayPhase);

  chart.render({
    stockMeta: stockData,
    source: stockData.source,
    adjustType: stockData.adjustType,
    intradayLabel: stockData.intradayLabel,
    currentDate: pbState.currentDate,
    currentTimestamp: pbState.timestamp,
    dayPhase: pbState.dayPhase,
    hasIntraday: pbState.hasIntraday,
    totalDaySlots: Math.max(48, pbState.totalIntradayBars),
    visibleIntradayBars,
    periodBars,
    prevClose,
    limits,
    trades: trading.trades,
    indexBars: visibleIndexBars,
    indexMeta: appState.indexData,
  });

  // 6. 账户与持仓面板
  const acc = trading.getAccountSummary(markPrice);
  $('accTotalAssets').textContent = `¥${acc.totalAssets.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  $('accCash').textContent = `¥${acc.cash.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  $('accMarketValue').textContent = `¥${acc.marketValue.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} (${acc.positionRatioPct}%)`;
  $('accShares').textContent = `${acc.totalShares} 股 (可卖 ${acc.availableShares})`;
  $('accAvgCost').textContent = acc.avgCost > 0 ? `¥${acc.avgCost.toFixed(2)}` : '--';
  $('accTotalPnl').textContent = `${acc.totalPnl >= 0 ? '+' : ''}¥${acc.totalPnl.toFixed(2)} (${acc.returnPct >= 0 ? '+' : ''}${acc.returnPct}%)`;
  $('accTotalPnl').className = acc.totalPnl > 0 ? 'text-up' : acc.totalPnl < 0 ? 'text-down' : 'text-flat';
  $('accMaxDrawdown').textContent = `-${acc.maxDrawdownPct}%`;

  // 7. 下单区涨跌停提示
  $('orderLimitsHint').textContent = limits.limitUp
    ? `涨停 ¥${limits.limitUp.toFixed(2)} / 跌停 ¥${limits.limitDown.toFixed(2)} · 买入${stockData.lotSize}股起`
    : '--';

  // 8. 事件流与成交记录
  const curTime = pb.getCurrentBar()?.time || (pbState.dayPhase === 'day_end' ? '15:00' : '09:15');
  const visEvents = appState.events.getVisibleEvents(pbState.currentDate, curTime, pbState.dayPhase);
  renderEventFeed($('eventFeedList'), visEvents, pbState.currentDate);
  renderTradesMiniLog($('recentTradesList'), trading.trades);
}

function handleOrderSubmit() {
  const pb = appState.playback;
  const trading = appState.trading;
  const stockData = appState.stockData;
  if (!pb || !trading) return;

  const shares = Number($('inputOrderShares').value);
  const res = trading.executeOrder({
    side: appState.orderSide,
    shares,
    playbackState: pb.getState(),
    currentBar: pb.getCurrentBar(),
    currentDailyBar: pb.getCurrentDailyBar(),
    prevDailyBar: pb.getPrevDailyBar(),
    frequencyLabel: stockData.intradayLabel,
  });

  if (!res.ok) {
    showToast(res.error, 'error', 4800);
    return;
  }

  const tr = res.trade;
  showToast(
    `模拟${tr.side === 'BUY' ? '买入' : '卖出'}成交：${tr.shares}股 @ ¥${tr.price.toFixed(2)}（区间 ¥${tr.barRange[0].toFixed(2)}~${tr.barRange[1].toFixed(2)}，费用 ¥${tr.totalFee.toFixed(2)}）`,
    tr.side === 'BUY' ? 'success' : 'info',
    4500
  );
  updateAllViews(pb.getState());
}

function openDayEndPrompt(dayRecord, pbState) {
  const acc = appState.trading.getAccountSummary(dayRecord.stockClose);
  const todayEvents = appState.events.getTodayVisibleEvents(pbState.currentDate, '15:00', 'day_end');
  const html = renderDayEndModalContent({
    stockMeta: appState.stockData,
    dayRecord,
    accountSummary: acc,
    playbackState: pbState,
    todayEvents,
  });

  openModal(html, (box) => {
    box.querySelector('[data-action="next-day"]')?.addEventListener('click', () => {
      closeModal();
      const entered = appState.playback.enterNextDay();
      // 若当前停留在多年 K 线视图，进入第二天后自动开始推进，直接观看新一天日 K 线实时跳动
      if (entered && appState.chart.mode === 'kline') {
        appState.playback.play();
      }
    });
    box.querySelector('[data-action="stage-summary"]')?.addEventListener('click', () => {
      openFinalSettlement(false);
    });
    box.querySelector('[data-action="view-kline"]')?.addEventListener('click', () => {
      closeModal();
      appState.chart.setMode('kline');
      updateAllViews(appState.playback.getState());
    });
    box.querySelector('[data-action="final-settlement"]')?.addEventListener('click', () => {
      openFinalSettlement(true);
    });
  });
}

function openFinalSettlement(isFinal) {
  const pb = appState.playback;
  pb.pause();
  const pbState = pb.getState();
  const finalPrice = getLatestMarkPrice();
  // 确保当前交易日已写入资金曲线
  if (appState.trading.equityCurve.length === 0 || appState.trading.equityCurve[appState.trading.equityCurve.length - 1].date !== pbState.currentDate) {
    appState.trading.recordDayEnd(pbState.currentDate, finalPrice);
  }
  const stats = appState.trading.getSettlementStats(finalPrice, appState.startStockPrice);
  const startDate = appState.stockData.daily[pbState.startDateIndex]?.date || '';
  const dateRangeLabel = `${startDate} ~ ${pbState.currentDate}`;

  openModal('', (box) => {
    renderFullSettlementModal(box, {
      stockMeta: appState.stockData,
      stats,
      isFinal,
      dateRangeLabel,
    });
    box.querySelector('[data-action="close-modal"]')?.addEventListener('click', () => closeModal());
    box.querySelector('[data-action="back-lobby"]')?.addEventListener('click', () => {
      closeModal();
      returnToLobby();
    });
  });
}

function returnToLobby() {
  if (appState.playback) {
    appState.playback.destroy();
    appState.playback = null;
  }
  $('trainerView').style.display = 'none';
  $('lobbyView').style.display = 'block';
  loadLobby();
}

function bindStaticEvents() {
  $('btnStartSession').addEventListener('click', startTrainingSession);
  $('btnRefreshIndex').addEventListener('click', async () => {
    const btn = $('btnRefreshIndex');
    btn.disabled = true;
    btn.textContent = '更新中...';
    try {
      await refreshSymbolOnline('sh.000001', 'index');
      showToast('上证指数真实日线已联网更新', 'success');
      await loadLobby();
    } catch (err) {
      showToast(`上证指数更新失败：${err.message}`, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ 更新上证指数';
    }
  });

  $('btnBackLobby').addEventListener('click', returnToLobby);
  $('btnOpenStageSummary').addEventListener('click', () => openFinalSettlement(false));
  $('btnEndSession').addEventListener('click', () => openFinalSettlement(true));

  // 视图切换：当日分时 <-> 多年 K 线总览
  $('btnModeIntraday').addEventListener('click', () => {
    appState.chart.setMode('intraday');
    updateAllViews(appState.playback.getState());
  });
  $('btnCloseIntraday').addEventListener('click', () => {
    appState.chart.setMode('kline');
    updateAllViews(appState.playback.getState());
  });
  $('btnModeKline').addEventListener('click', () => {
    appState.chart.setMode('kline');
    updateAllViews(appState.playback.getState());
  });

  document.querySelectorAll('[data-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-period]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      appState.chart.setPeriod(btn.dataset.period);
      updateAllViews(appState.playback.getState());
    });
  });

  $('chkShowMA').addEventListener('change', (e) => {
    appState.chart.showMA = e.target.checked;
    updateAllViews(appState.playback.getState());
  });
  $('chkShowMACD').addEventListener('change', (e) => {
    appState.chart.showMACD = e.target.checked;
    updateAllViews(appState.playback.getState());
  });

  // 按需联网拉取缺失区间的真实 5 分钟 K 线
  $('btnFetchMissing5m').addEventListener('click', async () => {
    const pb = appState.playback;
    const stock = appState.stockData;
    if (!pb || !stock) return;
    const curDate = pb.getCurrentDate();
    const endDate = stock.daily[pb.endDateIndex]?.date || curDate;
    const btn = $('btnFetchMissing5m');
    btn.disabled = true;
    btn.textContent = '联网拉取真实 5 分钟 K 线中...';
    try {
      const res = await fetchIntradayRangeOnline(stock.code, curDate, endDate);
      const reloaded = await fetchStockData(stock.code);
      appState.stockData = reloaded;
      pb.intradayByDate = reloaded.intradayByDate || {};
      showToast(`已成功拉取 ${res.fetchedDates.length} 个交易日的真实 5 分钟 K 线并缓存！`, 'success');
      updateAllViews(pb.getState());
    } catch (err) {
      showToast(err.message, 'error', 5500);
    } finally {
      btn.disabled = false;
      btn.textContent = '↻ 联网拉取该区间真实 5 分钟 K 线';
    }
  });

  // 播放控制
  $('btnPlayPause').addEventListener('click', () => appState.playback?.togglePlay());
  $('btnStepBack').addEventListener('click', () => appState.playback?.stepBackward());
  $('btnStepForward').addEventListener('click', () => appState.playback?.stepForward(false));
  $('btnJumpFrontier').addEventListener('click', () => appState.playback?.jumpToFrontier());
  $('btnQuickNextDay').addEventListener('click', () => {
    const entered = appState.playback?.enterNextDay();
    if (entered && appState.chart?.mode === 'kline') {
      appState.playback.play();
    }
  });

  document.querySelectorAll('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.playback?.setSpeed(Number(btn.dataset.speed));
    });
  });

  $('dayProgressSlider').addEventListener('input', (e) => {
    const val = Number(e.target.value);
    appState.playback?.seekDayProgress(val - 1);
  });

  // 买卖方向与仓位快捷按钮
  $('tabBuy').addEventListener('click', () => {
    appState.orderSide = 'BUY';
    $('tabBuy').classList.add('active');
    $('tabSell').classList.remove('active');
    $('btnSubmitOrder').textContent = '模拟买入下单';
    $('btnSubmitOrder').className = 'btn btn-buy';
  });
  $('tabSell').addEventListener('click', () => {
    appState.orderSide = 'SELL';
    $('tabSell').classList.add('active');
    $('tabBuy').classList.remove('active');
    $('btnSubmitOrder').textContent = '模拟卖出下单';
    $('btnSubmitOrder').className = 'btn btn-sell';
  });

  document.querySelectorAll('[data-fraction]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!appState.trading) return;
      const frac = Number(btn.dataset.fraction);
      const price = getLatestMarkPrice();
      const qty =
        appState.orderSide === 'BUY'
          ? appState.trading.computeBuySharesByFraction(frac, price)
          : appState.trading.computeSellSharesByFraction(frac);
      $('inputOrderShares').value = qty;
    });
  });

  $('btnSubmitOrder').addEventListener('click', handleOrderSubmit);

  // 点击遮罩关闭弹窗（非强制）
  $('modalOverlay').addEventListener('click', (e) => {
    if (e.target === $('modalOverlay')) closeModal();
  });

  window.addEventListener('resize', () => {
    if (appState.playback) updateAllViews(appState.playback.getState());
  });
}

init();
