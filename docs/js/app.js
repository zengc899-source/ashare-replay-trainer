/**
 * 主应用控制器 (app.js)
 * 串联：行情数据、播放控制、K线视图、事件系统、模拟交易、结算复盘与 UI 模块。
 */

import {
  aggregatePeriodBars,
  fetchCampaignsList,
  fetchEventsData,
  fetchIndexData,
  fetchIntradayRangeOnline,
  fetchStockData,
  fetchStockList,
  getVisibleDailyBars,
  getVisibleIndexBars,
  refreshSymbolOnline,
} from './marketData.js?v=1797415708';
import {
  analyzeDailyStructure,
  bindCheckpointInteractive,
  buildCheckpointModalHtml,
  buildPreBriefingModalHtml,
  CampaignTracker,
  renderCampaignCards,
} from './campaignMode.js?v=1797415708';
import { PlaybackController } from './playback.js?v=1797415708';
import { EventSystem } from './eventSystem.js?v=1797415708';
import { SimTradingEngine } from './simTrading.js?v=1797415708';
import { ChartViewController } from './chartView.js?v=1797415708';
import { renderDayEndModalContent, renderFullSettlementModal } from './settlement.js?v=1797415708';
import { closeModal, openModal, renderEventFeed, renderStockLobbyGrid, renderTradesMiniLog, showToast } from './ui.js?v=1797415708';

const HISTORY_STORAGE_KEY = 'ashare_replay_history_v1';
const AUTH_STORAGE_KEY = 'ashare_access_unlocked_v1';
const DISPLAY_SETTINGS_KEY = 'ashare_display_settings_v1';
const PASS_SHA256 = '5994471abb01112afcc18159f6cc74b4f511b99806da59b3caf5a9c173cacfc5'; // sha256("12345")

const appState = {
  stocksList: [],
  indicesList: [],
  campaignsList: [],
  activeCampaign: null,
  campaignTracker: null,
  selectedCode: null,
  lobbySearch: '',
  lobbyFilter: 'all',
  stockData: null,
  indexData: null,
  playback: null,
  events: null,
  trading: null,
  chart: null,
  orderSide: 'BUY',
  startStockPrice: 0,
  guardTriggeredSide: null,
};

const $ = (id) => document.getElementById(id);

async function verifyPassword(inputVal) {
  const val = String(inputVal || '').trim();
  if (window.crypto && window.crypto.subtle) {
    const buf = await window.crypto.subtle.digest('SHA-256', new TextEncoder().encode(val));
    const hex = Array.from(new Uint8Array(buf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    return hex === PASS_SHA256;
  }
  // 兼容非 HTTPS 局域网环境
  return val === String.fromCharCode(49, 50, 51, 52, 53);
}

function setupAuthGate() {
  const overlay = $('authGateOverlay');
  const input = $('authPasswordInput');
  const errEl = $('authErrorMsg');
  const rememberChk = $('authRememberChk');
  const submitBtn = $('btnAuthSubmit');
  if (!overlay) return;

  const isUnlocked =
    localStorage.getItem(AUTH_STORAGE_KEY) === '1' || sessionStorage.getItem(AUTH_STORAGE_KEY) === '1';
  if (isUnlocked) {
    overlay.classList.add('unlocked');
  } else {
    setTimeout(() => input?.focus(), 60);
  }

  const doUnlock = async () => {
    const ok = await verifyPassword(input?.value || '');
    if (ok) {
      if (rememberChk?.checked) {
        localStorage.setItem(AUTH_STORAGE_KEY, '1');
      } else {
        sessionStorage.setItem(AUTH_STORAGE_KEY, '1');
      }
      if (errEl) errEl.style.display = 'none';
      if (input) input.value = '';
      overlay.classList.add('unlocked');
      showToast('密码验证通过，欢迎进入复盘训练场！', 'success', 2500);
    } else {
      if (errEl) {
        errEl.textContent = '密码错误，请重新输入';
        errEl.style.display = 'block';
      }
      input?.select();
    }
  };

  submitBtn?.addEventListener('click', doUnlock);
  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doUnlock();
  });

  $('btnLockApp')?.addEventListener('click', () => {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
    overlay.classList.remove('unlocked');
    setTimeout(() => input?.focus(), 60);
  });
}

function loadDisplaySettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(DISPLAY_SETTINGS_KEY) || '{}');
    return {
      orientation: raw.orientation || 'auto', // 'auto' | 'landscape_cw' | 'landscape_ccw' | 'portrait'
      layout: raw.layout || 'side',           // 'side' | 'chart_only'
    };
  } catch {
    return { orientation: 'auto', layout: 'side' };
  }
}

async function applyDisplaySettings(settings, userTriggered = false) {
  localStorage.setItem(DISPLAY_SETTINGS_KEY, JSON.stringify(settings));
  document.body.classList.remove('mobile-force-landscape', 'mobile-force-landscape-ccw', 'layout-chart-only');

  if (settings.layout === 'chart_only') {
    document.body.classList.add('layout-chart-only');
  }

  const btn = $('btnMobileLandscape');
  if (settings.orientation === 'landscape_cw' || settings.orientation === 'landscape_ccw') {
    let lockedNative = false;
    if (userTriggered) {
      try {
        if (document.documentElement.requestFullscreen && screen.orientation?.lock) {
          await document.documentElement.requestFullscreen();
          await screen.orientation.lock(settings.orientation === 'landscape_cw' ? 'landscape-primary' : 'landscape-secondary');
          lockedNative = true;
        }
      } catch {
        lockedNative = false;
      }
    }
    if (!lockedNative) {
      document.body.classList.add(settings.orientation === 'landscape_cw' ? 'mobile-force-landscape' : 'mobile-force-landscape-ccw');
    }
    if (btn) btn.textContent = '✕ 退出横屏';
  } else {
    if (userTriggered) {
      try {
        screen.orientation?.unlock?.();
        if (settings.orientation === 'portrait' && screen.orientation?.lock) {
          await screen.orientation.lock('portrait').catch(() => {});
        }
        if (document.fullscreenElement) await document.exitFullscreen();
      } catch {
        // ignore
      }
    }
    if (btn) btn.textContent = '📱 横屏看图';
  }

  setTimeout(() => {
    if (appState.playback) updateAllViews(appState.playback.getState());
  }, 160);
}

function openDisplaySettingsModal() {
  const cur = loadDisplaySettings();
  openModal(
    `
    <div class="modal-header">
      <h3>⚙️ 屏幕旋转与自适应显示设置</h3>
      <span class="muted-text">自动保存，适配电脑 / 手机竖屏 / 手机横屏</span>
    </div>

    <div class="section-sub">一、屏幕方向模式（手机端可一键横过来并自适应）</div>
    <div class="settings-option-grid" id="optOrientationGrid">
      <button type="button" class="settings-choice ${cur.orientation === 'auto' ? 'active' : ''}" data-ori="auto">
        <strong>📱 自动跟随旋转（默认）</strong>
        <span>手机横握自动切换横屏自适应，竖握保持竖屏</span>
      </button>
      <button type="button" class="settings-choice ${cur.orientation === 'landscape_cw' ? 'active' : ''}" data-ori="landscape_cw">
        <strong>🔄 强制横屏（向右转 90°）</strong>
        <span>手机锁着竖屏也能直接横过来全屏自适应看盘</span>
      </button>
      <button type="button" class="settings-choice ${cur.orientation === 'landscape_ccw' ? 'active' : ''}" data-ori="landscape_ccw">
        <strong>🔄 强制横屏（向左转 270°）</strong>
        <span>适合习惯左手横握手机看图的方向</span>
      </button>
      <button type="button" class="settings-choice ${cur.orientation === 'portrait' ? 'active' : ''}" data-ori="portrait">
        <strong>🔒 保持竖屏</strong>
        <span>关闭强制旋转，恢复正常竖屏浏览</span>
      </button>
    </div>

    <div class="section-sub">二、看盘页面布局模式</div>
    <div class="settings-option-grid" id="optLayoutGrid">
      <button type="button" class="settings-choice ${cur.layout === 'side' ? 'active' : ''}" data-lay="side">
        <strong>📊 图表 + 交易事件双栏（默认）</strong>
        <span>左侧 K 线图，右侧账户、买卖与事件流</span>
      </button>
      <button type="button" class="settings-choice ${cur.layout === 'chart_only' ? 'active' : ''}" data-lay="chart_only">
        <strong>📈 纯享全宽大图表模式</strong>
        <span>隐藏右侧栏，让分时与多年 K 线铺满 100% 屏幕</span>
      </button>
    </div>

    <div class="modal-actions">
      <button class="btn btn-primary" data-action="close-modal">完成设置</button>
    </div>
    `,
    (box) => {
      let state = { ...cur };
      box.querySelectorAll('[data-ori]').forEach((b) => {
        b.addEventListener('click', () => {
          box.querySelectorAll('[data-ori]').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          state.orientation = b.dataset.ori;
          applyDisplaySettings(state, true);
          showToast('屏幕方向已切换并保存', 'success', 2200);
        });
      });
      box.querySelectorAll('[data-lay]').forEach((b) => {
        b.addEventListener('click', () => {
          box.querySelectorAll('[data-lay]').forEach((x) => x.classList.remove('active'));
          b.classList.add('active');
          state.layout = b.dataset.lay;
          applyDisplaySettings(state, false);
          showToast(state.layout === 'chart_only' ? '已切换纯享大图表模式' : '已恢复双栏看盘布局', 'info', 2200);
        });
      });
      box.querySelector('[data-action="close-modal"]')?.addEventListener('click', closeModal);
    }
  );
}

async function init() {
  setupAuthGate();
  applyDisplaySettings(loadDisplaySettings(), false);
  bindStaticEvents();
  await loadLobby();
}

async function loadLobby() {
  try {
    const [data, campData] = await Promise.all([fetchStockList(), fetchCampaignsList()]);
    appState.stocksList = data.stocks || [];
    appState.indicesList = data.indices || [];
    appState.campaignsList = campData.campaigns || [];

    // 默认选中第一只已有缓存的股票
    if (!appState.selectedCode) {
      const cachedOne = appState.stocksList.find((s) => s.cached);
      appState.selectedCode = cachedOne ? cachedOne.code : appState.stocksList[0]?.code || null;
    }

    renderCampaignCards($('campaignsGrid'), appState.campaignsList, (campaign) => {
      openCampaignBriefingModal(campaign, false);
    });
    renderLobby();
  } catch (err) {
    showToast(`加载股票池失败：${err.message}`, 'error', 5000);
  }
}

function openCampaignBriefingModal(campaign, isInSession = false) {
  openModal(buildPreBriefingModalHtml(campaign, isInSession), (box) => {
    box.querySelector('[data-action="close-modal"]')?.addEventListener('click', closeModal);
    box.querySelector('[data-action="launch-campaign"]')?.addEventListener('click', () => {
      closeModal();
      startCampaignSession(campaign);
    });
  });
}

async function startCampaignSession(campaign) {
  const capital = Math.max(10000, Number($('inputInitialCapital')?.value) || campaign.recommendedCapital || 200000);
  showToast(`正在加载沉浸专题：${campaign.name} (${campaign.startDate} ~ ${campaign.endDate})...`, 'info', 3000);
  try {
    const [stockData, eventsRes] = await Promise.all([fetchStockData(campaign.code), fetchEventsData(campaign.code)]);
    let indexData = null;
    try {
      indexData = await fetchIndexData('sh.000001');
    } catch {
      // ignore
    }

    const daily = stockData.daily || [];
    const startIdx = Math.max(0, daily.findIndex((d) => d.date >= campaign.startDate));
    let endIdx = daily.findIndex((d) => d.date >= campaign.endDate);
    if (endIdx < 0) endIdx = daily.length - 1;

    if (appState.playback) appState.playback.destroy();

    appState.activeCampaign = campaign;
    appState.campaignTracker = new CampaignTracker(campaign);
    appState.stockData = stockData;
    appState.indexData = indexData;
    appState.playback = new PlaybackController(stockData, {
      startDateIndex: startIdx,
      endDateIndex: endIdx,
    });

    // 合并专题专属高密度事件 + 通用事件（去重）
    const mergedEventsMap = new Map();
    for (const e of eventsRes.events || []) mergedEventsMap.set(e.id, e);
    for (const e of campaign.campaignEvents || []) mergedEventsMap.set(e.id, e);
    appState.events = new EventSystem(Array.from(mergedEventsMap.values()), daily[startIdx].date);

    appState.trading = new SimTradingEngine(stockData, { initialCapital: capital });
    appState.trading.onNewTradingDay(daily[startIdx].date);
    appState.startStockPrice = daily[startIdx].preclose || daily[startIdx].open;
    appState.guardTriggeredSide = null;
    if ($('inputTakeProfit')) $('inputTakeProfit').value = '';
    if ($('inputStopLoss')) $('inputStopLoss').value = '';
    if ($('sessionNotesInput')) $('sessionNotesInput').value = '';

    if (!appState.chart) {
      appState.chart = new ChartViewController({
        mainCanvas: $('mainChartCanvas'),
        indexCanvas: $('indexMiniCanvas'),
        tooltipEl: $('chartTooltip'),
      });
      appState.chart.onViewportChange = (vp) => {
        const slider = $('klineScrollSlider');
        const label = $('klineRangeLabel');
        if (slider) {
          slider.disabled = vp.maxOffset <= 0;
          slider.value = String(Math.round(vp.scrollRatio * 1000));
        }
        if (label) {
          label.textContent =
            vp.maxOffset > 0
              ? `${vp.startDate} ~ ${vp.endDate} (${vp.visibleBars}/${vp.totalBars}根)`
              : `${vp.startDate} ~ ${vp.endDate} (全量${vp.totalBars}根，点🔍+放大可左右滑)`;
        }
      };
    }

    // 重点专题默认直接进入「多年 K 线总览（日线）」，方便结合日线均线/量价/事件做深度「该不该买」学习（随时可切当日分时）
    appState.chart.setMode('kline');
    appState.chart.setPeriod('1d');
    document.querySelectorAll('[data-period]').forEach((b) => {
      b.classList.toggle('active', b.dataset.period === '1d');
    });

    appState.playback.onChange((pbState, eventType) => {
      onPlaybackUpdate(pbState, eventType);
    });

    $('lobbyView').style.display = 'none';
    $('trainerView').style.display = 'flex';
    if ($('btnViewCampaignBriefing')) $('btnViewCampaignBriefing').style.display = 'inline-flex';

    onPlaybackUpdate(appState.playback.getState(), 'init');
    showToast(`🔥 已进入专题实战：${campaign.title}！关键拐点将自动暂停弹出决策思考卡。`, 'success', 5500);
  } catch (err) {
    showToast(`启动专题失败：${err.message}`, 'error', 5000);
  }
}

function getFilteredStocks() {
  const kw = (appState.lobbySearch || '').trim().toLowerCase();
  const f = appState.lobbyFilter || 'all';
  return (appState.stocksList || []).filter((s) => {
    if (f === 'small' && !s.capTier) return false;
    if (f === 'leader' && s.capTier) return false;
    if (f === '20cm' && (s.limitPct || 0.1) < 0.2) return false;
    if (kw) {
      const hay = `${s.name} ${s.symbol} ${s.code} ${s.industry} ${s.board} ${s.description || ''}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

function renderLobby() {
  const grid = $('stockLobbyGrid');
  const filtered = getFilteredStocks();
  renderStockLobbyGrid(
    grid,
    filtered,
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
  const dateInput = $('inputCustomStartDate');
  if (sel) {
    if (dateInput && sel.dailyRange && sel.dailyRange.length === 2) {
      dateInput.min = sel.dailyRange[0];
      dateInput.max = sel.dailyRange[1];
      if (!dateInput.value || dateInput.value < sel.dailyRange[0] || dateInput.value > sel.dailyRange[1]) {
        dateInput.value = sel.intradayRange && sel.intradayRange.length === 2 ? sel.intradayRange[0] : sel.dailyRange[0];
      }
    }
    const chosenDate = dateInput?.value || '';
    const inIntraday =
      sel.intradayRange &&
      sel.intradayRange.length === 2 &&
      chosenDate >= sel.intradayRange[0] &&
      chosenDate <= sel.intradayRange[1];
    const dateNote =
      $('selectStartMode')?.value === 'custom_date'
        ? inIntraday
          ? ` · 📅 自选起点 ${chosenDate}（含真实 5 分钟分时）`
          : ` · 📅 自选起点 ${chosenDate}（日线步进复盘，本地端可补拉5分钟分时）`
        : '';

    infoEl.innerHTML = `已选择明牌标的：<strong>${sel.name} (${sel.symbol})</strong> · ${sel.board} (±${Math.round(sel.limitPct * 100)}%) · ${
      sel.cached ? `本地已缓存 ${sel.dailyCount} 条日线 / ${sel.intradayDaysCount} 天真实5分钟K线` : '⚠️ 尚未缓存本地数据'
    }${dateNote}`;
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

    if (startMode === 'custom_date') {
      const customDate = $('inputCustomStartDate')?.value || '';
      if (customDate) {
        const idxCustom = daily.findIndex((d) => d.date >= customDate);
        if (idxCustom >= 0) {
          startIdx = idxCustom;
          endIdx = Math.min(daily.length - 1, idxCustom + daysLen - 1);
        } else {
          startIdx = Math.max(0, daily.length - daysLen);
          endIdx = daily.length - 1;
        }
      }
    } else if (startMode === 'recent_intraday' && intradayDates.length > 0) {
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

    appState.activeCampaign = null;
    appState.campaignTracker = null;
    if ($('btnViewCampaignBriefing')) $('btnViewCampaignBriefing').style.display = 'none';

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
    appState.guardTriggeredSide = null;
    if ($('inputTakeProfit')) $('inputTakeProfit').value = '';
    if ($('inputStopLoss')) $('inputStopLoss').value = '';
    if ($('sessionNotesInput')) $('sessionNotesInput').value = '';

    if (!appState.chart) {
      appState.chart = new ChartViewController({
        mainCanvas: $('mainChartCanvas'),
        indexCanvas: $('indexMiniCanvas'),
        tooltipEl: $('chartTooltip'),
      });
      appState.chart.onViewportChange = (vp) => {
        const slider = $('klineScrollSlider');
        const label = $('klineRangeLabel');
        if (slider) {
          slider.disabled = vp.maxOffset <= 0;
          slider.value = String(Math.round(vp.scrollRatio * 1000));
        }
        if (label) {
          label.textContent =
            vp.maxOffset > 0
              ? `${vp.startDate} ~ ${vp.endDate} (${vp.visibleBars}/${vp.totalBars}根)`
              : `${vp.startDate} ~ ${vp.endDate} (全量${vp.totalBars}根，点🔍+放大可左右滑)`;
        }
      };
    }
    // 若起始交易日有本地真实分时则默认打开分时折线，否则自动切到多年 K 线视图
    // 重点专题默认直接进入「多年 K 线总览（日线）」，方便结合日线均线/量价/事件做深度「该不该买」学习（随时可切当日分时）
    appState.chart.setMode('kline');
    appState.chart.setPeriod('1d');
    document.querySelectorAll('[data-period]').forEach((b) => {
      b.classList.toggle('active', b.dataset.period === '1d');
    });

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

  // 专题模式：检查是否触发关键拐点决策思考卡（严格按时间触发，自动暂停）
  if (appState.campaignTracker && pbState.isAtFrontier && (eventType === 'init' || eventType === 'new_day' || eventType === 'tick')) {
    const cp = appState.campaignTracker.checkCheckpoint(pbState.currentDate, curTime, pbState.dayPhase);
    if (cp) {
      pb.pause();
      updateAllViews(pbState);
      openModal(buildCheckpointModalHtml(appState.activeCampaign, cp, getLatestMarkPrice()), (box) => {
        bindCheckpointInteractive(box, cp, appState.campaignTracker);
        box.querySelector('[data-action="cp-decide"]')?.addEventListener('click', closeModal);
        box.querySelector('[data-action="cp-continue"]')?.addEventListener('click', () => {
          closeModal();
          pb.play();
        });
      });
      return;
    }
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

  // 止盈 / 止损条件单触发检查（持仓且盘中播放时自动暂停并醒目提醒）
  if (eventType === 'tick' && trading.totalShares > 0 && pbState.isAtFrontier) {
    const curP = getLatestMarkPrice();
    const tp = Number($('inputTakeProfit')?.value || 0);
    const sl = Number($('inputStopLoss')?.value || 0);
    if (tp > 0 && curP >= tp && appState.guardTriggeredSide !== 'TP') {
      appState.guardTriggeredSide = 'TP';
      pb.pause();
      showToast(`🎯 触发止盈提醒！现价 ¥${curP.toFixed(2)} 已达设定止盈价 ¥${tp.toFixed(2)}，已自动暂停播放。`, 'success', 7000);
    } else if (sl > 0 && curP <= sl && appState.guardTriggeredSide !== 'SL') {
      appState.guardTriggeredSide = 'SL';
      pb.pause();
      showToast(`🛑 触发止损提醒！现价 ¥${curP.toFixed(2)} 已跌破设定止损价 ¥${sl.toFixed(2)}，已自动暂停播放。`, 'error', 7000);
    }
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
  if ($('intradaySubControls')) $('intradaySubControls').style.display = chart.mode === 'intraday' ? 'flex' : 'none';
  $('klineSubControls').style.display = chart.mode === 'kline' ? 'flex' : 'none';
  if ($('klineTimelineBar')) $('klineTimelineBar').style.display = chart.mode === 'kline' ? 'flex' : 'none';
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

  // 5.5 实时日线结构看盘教练条（严格基于截至当前时刻的 visibleDailyBars，绝不剧透未来）
  const coachBar = $('dailyCoachBar');
  if (coachBar) {
    if (chart.mode === 'kline' || appState.activeCampaign) {
      const diag = analyzeDailyStructure(visibleDailyBars);
      if (diag) {
        coachBar.style.display = 'flex';
        coachBar.innerHTML = `
          <div class="coach-pills-row">
            <strong style="color:#38bdf8;">📐 日线结构实时解读 (${diag.date})</strong>
            <span class="coach-pill ${diag.trendLevel}">${diag.trendLabel}</span>
            <span class="coach-pill">MA20乖离 ${diag.bias20 >= 0 ? '+' : ''}${diag.bias20}%</span>
            <span class="coach-pill">${diag.volLabel}</span>
            <span class="coach-pill">${diag.macdLabel}</span>
          </div>
          <div class="coach-advice-line">${diag.advice}</div>
        `;
      } else {
        coachBar.style.display = 'none';
      }
    } else {
      coachBar.style.display = 'none';
    }
  }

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

function saveSessionHistoryRecord(record) {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    list.unshift(record);
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(list.slice(0, 50)));
  } catch {
    // ignore storage quota errors
  }
}

function openHistoryModal() {
  let list = [];
  try {
    list = JSON.parse(localStorage.getItem(HISTORY_STORAGE_KEY) || '[]');
  } catch {
    list = [];
  }
  const rows =
    list.length > 0
      ? list
          .map(
            (r) => `
          <tr>
            <td>${r.finishedAt}</td>
            <td><strong>${r.stockName}</strong> <span class="muted-text">${r.symbol}</span></td>
            <td class="muted-text">${r.dateRange}</td>
            <td class="${r.returnPct >= 0 ? 'text-up' : 'text-down'}">${r.returnPct >= 0 ? '+' : ''}${r.returnPct}%</td>
            <td class="${r.excessReturnPct >= 0 ? 'text-up' : 'text-down'}">${r.excessReturnPct >= 0 ? '+' : ''}${r.excessReturnPct}%</td>
            <td class="text-down">-${r.maxDrawdownPct}%</td>
            <td>${r.winRatePct}% (${r.totalTradesCount}笔)</td>
          </tr>`
          )
          .join('')
      : `<tr><td colspan="7" class="muted-text" style="text-align:center;padding:18px;">暂无历史结算战绩，完成一局最终结算后将自动记录在此。</td></tr>`;

  openModal(
    `
    <div class="modal-header">
      <h3>🏆 我的历史复盘战绩（本地记录）</h3>
      <span class="muted-text">共 ${list.length} 局记录</span>
    </div>
    <div class="trades-table-wrap">
      <table class="data-table">
        <thead>
          <tr><th>完成时间</th><th>标的</th><th>训练区间</th><th>总收益率</th><th>超额收益</th><th>最大回撤</th><th>胜率/笔数</th></tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    </div>
    <div class="modal-actions">
      ${list.length ? `<button class="btn btn-outline-danger" data-action="clear-history">清空战绩</button>` : ''}
      <button class="btn btn-primary" data-action="close-modal">关闭</button>
    </div>
    `,
    (box) => {
      box.querySelector('[data-action="close-modal"]')?.addEventListener('click', closeModal);
      box.querySelector('[data-action="clear-history"]')?.addEventListener('click', () => {
        localStorage.removeItem(HISTORY_STORAGE_KEY);
        closeModal();
        showToast('已清空本地历史战绩记录', 'info');
      });
    }
  );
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
  const sessionNotes = $('sessionNotesInput')?.value || '';

  if (isFinal) {
    saveSessionHistoryRecord({
      finishedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      stockName: appState.stockData.name,
      symbol: appState.stockData.symbol,
      dateRange: dateRangeLabel,
      returnPct: stats.returnPct,
      excessReturnPct: stats.excessReturnPct,
      maxDrawdownPct: stats.maxDrawdownPct,
      winRatePct: stats.winRatePct,
      totalTradesCount: stats.totalTradesCount,
    });
  }

  openModal('', (box) => {
    renderFullSettlementModal(box, {
      stockMeta: appState.stockData,
      stats,
      isFinal,
      dateRangeLabel,
      sessionNotes,
      activeCampaign: appState.activeCampaign,
      decisionLog: appState.campaignTracker?.decisionLog || [],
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

  $('btnDisplaySettingsLobby')?.addEventListener('click', openDisplaySettingsModal);
  $('btnDisplaySettingsTrainer')?.addEventListener('click', openDisplaySettingsModal);

  $('btnBackLobby').addEventListener('click', () => {
    returnToLobby();
  });

  // 快捷「📱 横屏看图」按钮（与屏幕设置同步）
  $('btnMobileLandscape')?.addEventListener('click', async () => {
    const cur = loadDisplaySettings();
    const isLandscape =
      cur.orientation === 'landscape_cw' ||
      cur.orientation === 'landscape_ccw' ||
      document.body.classList.contains('mobile-force-landscape') ||
      document.body.classList.contains('mobile-force-landscape-ccw') ||
      Boolean(document.fullscreenElement);

    const next = { ...cur, orientation: isLandscape ? 'auto' : 'landscape_cw' };
    await applyDisplaySettings(next, true);
    showToast(next.orientation === 'auto' ? '已恢复自动方向' : '已切换横屏自适应（可在「⚙️ 屏幕设置」调整左右旋转方向）', 'info', 3000);
  });

  window.addEventListener('orientationchange', () => {
    setTimeout(() => {
      if (appState.playback) updateAllViews(appState.playback.getState());
    }, 200);
  });
  $('btnViewCampaignBriefing')?.addEventListener('click', () => {
    if (appState.activeCampaign) {
      appState.playback?.pause();
      openCampaignBriefingModal(appState.activeCampaign, true);
    }
  });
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

  document.querySelectorAll('[data-intraday-style]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('[data-intraday-style]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      appState.chart?.setIntradayStyle(btn.dataset.intradayStyle);
    });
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

  // 多年 K 线时间轴左右滑动与缩放
  $('klineScrollSlider')?.addEventListener('input', (e) => {
    appState.chart?.setScrollRatio(Number(e.target.value) / 1000);
  });
  $('btnKlinePanLeft')?.addEventListener('click', () => {
    const step = Math.max(10, Math.round((appState.chart?.visibleCount || 150) * 0.3));
    appState.chart?.panBy(step);
  });
  $('btnKlinePanRight')?.addEventListener('click', () => {
    const step = Math.max(10, Math.round((appState.chart?.visibleCount || 150) * 0.3));
    appState.chart?.panBy(-step);
  });
  $('btnKlineZoomIn')?.addEventListener('click', () => appState.chart?.zoomIn());
  $('btnKlineZoomOut')?.addEventListener('click', () => appState.chart?.zoomOut());
  $('btnKlineFitAll')?.addEventListener('click', () => appState.chart?.fitAllHistory());
  $('btnKlineLatest')?.addEventListener('click', () => appState.chart?.resetToLatest());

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

  // 大厅搜索、分类筛选、随机选股与历史战绩
  $('inputStockSearch')?.addEventListener('input', (e) => {
    appState.lobbySearch = e.target.value;
    renderLobby();
  });
  document.querySelectorAll('.filter-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      appState.lobbyFilter = btn.dataset.filter || 'all';
      renderLobby();
    });
  });
  $('btnRandomStock')?.addEventListener('click', () => {
    const pool = getFilteredStocks().filter((s) => s.cached);
    if (!pool.length) {
      showToast('当前筛选条件下暂无已缓存股票', 'warning');
      return;
    }
    const pick = pool[Math.floor(Math.random() * pool.length)];
    appState.selectedCode = pick.code;
    renderLobby();
    showToast(`🎲 随机抽中：${pick.name} (${pick.symbol}) · ${pick.industry}`, 'info', 3500);
  });
  $('btnShowHistory')?.addEventListener('click', openHistoryModal);

  // 自定义开始日期：一旦修改日期自动切换到「自定义开始日期」模式并刷新提示
  $('inputCustomStartDate')?.addEventListener('change', () => {
    if ($('selectStartMode')) $('selectStartMode').value = 'custom_date';
    renderLobby();
  });
  $('selectStartMode')?.addEventListener('change', () => {
    renderLobby();
  });

  // 止盈 / 止损快捷设置
  $('btnAutoGuard')?.addEventListener('click', () => {
    const base = appState.trading?.avgCost > 0 ? appState.trading.avgCost : getLatestMarkPrice();
    if (!base || base <= 0) return;
    $('inputTakeProfit').value = (base * 1.1).toFixed(2);
    $('inputStopLoss').value = (base * 0.95).toFixed(2);
    appState.guardTriggeredSide = null;
    showToast(`已按基准价 ¥${base.toFixed(2)} 设置：止盈 ¥${(base * 1.1).toFixed(2)} (+10%) / 止损 ¥${(base * 0.95).toFixed(2)} (-5%)`, 'info', 3500);
  });
  $('btnClearGuard')?.addEventListener('click', () => {
    $('inputTakeProfit').value = '';
    $('inputStopLoss').value = '';
    appState.guardTriggeredSide = null;
  });
  $('inputTakeProfit')?.addEventListener('input', () => { appState.guardTriggeredSide = null; });
  $('inputStopLoss')?.addEventListener('input', () => { appState.guardTriggeredSide = null; });

  // 复盘笔记一键插入当前时间价位
  $('btnInsertNoteStamp')?.addEventListener('click', () => {
    if (!appState.playback) return;
    const pbState = appState.playback.getState();
    const p = getLatestMarkPrice();
    const stamp = `[${pbState.timestamp} @ ¥${p.toFixed(2)}] `;
    const ta = $('sessionNotesInput');
    ta.value = ta.value ? `${ta.value}\n${stamp}` : stamp;
    ta.focus();
  });

  // 专业键盘快捷键（仅在训练页面且非输入框聚焦时触发）
  window.addEventListener('keydown', (e) => {
    if (!appState.playback || $('trainerView').style.display === 'none') return;
    const tag = (e.target?.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    if ($('modalOverlay').classList.contains('open')) {
      if (e.key === 'Escape') closeModal();
      return;
    }

    if (e.code === 'Space') {
      e.preventDefault();
      appState.playback.togglePlay();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      appState.playback.stepForward(false);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      appState.playback.stepBackward();
    } else if (e.key === '1') {
      appState.playback.setSpeed(1);
    } else if (e.key === '2') {
      appState.playback.setSpeed(5);
    } else if (e.key === '3') {
      appState.playback.setSpeed(20);
    } else if (e.key === '4') {
      appState.playback.setSpeed(60);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const nextMode = appState.chart.mode === 'intraday' ? 'kline' : 'intraday';
      appState.chart.setMode(nextMode);
      updateAllViews(appState.playback.getState());
    } else if (e.key === 'b' || e.key === 'B') {
      $('tabBuy').click();
    } else if (e.key === 's' || e.key === 'S') {
      $('tabSell').click();
    }
  });

  window.addEventListener('resize', () => {
    if (appState.playback) updateAllViews(appState.playback.getState());
  });
}

init();
