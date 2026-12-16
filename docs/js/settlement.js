/**
 * 结算与复盘模块 (settlement.js)
 * 职责：
 * 1. 当日结束弹窗：展示当日盈亏、总收益率，并提供「进入第二天」「查看阶段总结」「查看截至今天的完整 K 线」「结束本局并最终结算」；
 * 2. 阶段总结与最终结算全量复盘：展示每笔交易、胜率、盈亏比、资金曲线、最大回撤与纪律复盘建议。
 */

import { renderEquityCurveCanvas } from './chartView.js?v=1797415450';
import { buildCampaignStageReviewHtml } from './campaignMode.js?v=1797415450';

function clsPnl(v) {
  if (v > 0) return 'text-up';
  if (v < 0) return 'text-down';
  return 'text-flat';
}

function fmtMoney(v) {
  const n = Number(v || 0);
  return `${n >= 0 ? '+' : ''}¥${n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function renderDayEndModalContent({
  stockMeta,
  dayRecord,
  accountSummary,
  playbackState,
  todayEvents,
}) {
  const isLastDay = playbackState.dateIndex >= playbackState.endDateIndex;
  const eventsHtml =
    todayEvents && todayEvents.length > 0
      ? todayEvents
          .map(
            (e) =>
              `<div class="mini-event-row"><span class="badge badge-${e.isRumor ? 'rumor' : e.category === '利好' ? 'bull' : e.category === '利空' ? 'bear' : 'neutral'}">${e.category}</span> <span>${e.title}</span></div>`
          )
          .join('')
      : '<div class="muted-text">当日无收录重大公告或事件。</div>';

  return `
    <div class="modal-header">
      <h3>📅 ${dayRecord.date} 收盘结算（第 ${playbackState.dayNumber} / ${playbackState.totalDays} 个交易日）</h3>
      <span class="badge badge-neutral">${stockMeta.name} ${stockMeta.symbol}</span>
    </div>
    <div class="summary-grid">
      <div class="stat-box">
        <div class="stat-label">当日收盘价</div>
        <div class="stat-val">¥${dayRecord.stockClose.toFixed(2)}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">当日盈亏</div>
        <div class="stat-val ${clsPnl(dayRecord.dayPnl)}">${fmtMoney(dayRecord.dayPnl)} (${dayRecord.dayReturnPct >= 0 ? '+' : ''}${dayRecord.dayReturnPct}%)</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">当前总资产</div>
        <div class="stat-val">¥${accountSummary.totalAssets.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">累计收益率 / 最大回撤</div>
        <div class="stat-val ${clsPnl(accountSummary.returnPct)}">${accountSummary.returnPct >= 0 ? '+' : ''}${accountSummary.returnPct}% <span class="muted-text">/ -${accountSummary.maxDrawdownPct}%</span></div>
      </div>
    </div>
    <div class="day-end-events">
      <div class="section-sub">当日已揭晓消息回顾</div>
      ${eventsHtml}
    </div>
    <div class="modal-actions">
      ${
        isLastDay
          ? `<button class="btn btn-primary" data-action="final-settlement">🏁 已达训练终点，查看最终结算复盘</button>`
          : `<button class="btn btn-primary" data-action="next-day">▶ 进入第二天</button>`
      }
      <button class="btn btn-secondary" data-action="stage-summary">📊 查看阶段总结</button>
      <button class="btn btn-secondary" data-action="view-kline">📈 查看截至今天的完整 K 线</button>
      ${!isLastDay ? `<button class="btn btn-outline-danger" data-action="final-settlement">提前结束并最终结算</button>` : ''}
    </div>
  `;
}

export function renderFullSettlementModal(containerEl, { stockMeta, stats, isFinal, dateRangeLabel, sessionNotes = '', activeCampaign = null, decisionLog = [] }) {
  const diagnostics = [];
  if (stats.totalTradesCount === 0) {
    diagnostics.push('本局全程空仓观望，零回撤但也错过了潜在波段机会。');
  } else {
    if (stats.excessReturnPct > 0) {
      diagnostics.push(`跑赢同期持股基准 +${stats.excessReturnPct}%，波段择时或仓位控制发挥了正向作用。`);
    } else if (stats.excessReturnPct < 0) {
      diagnostics.push(`跑输同期持股基准 ${stats.excessReturnPct}%，建议复盘买卖点是否存在过早止盈或追高回撤。`);
    }
    if (stats.maxDrawdownPct > 15) {
      diagnostics.push(`最大回撤达到 -${stats.maxDrawdownPct}%，偏高，建议在弱市或利空落地时加强分批建仓与止损纪律。`);
    } else {
      diagnostics.push(`最大回撤控制在 -${stats.maxDrawdownPct}% 以内，风险控制较为稳健。`);
    }
    if (stats.totalFeesPaid > stats.initialCapital * 0.005) {
      diagnostics.push(`累计交易费用 ¥${stats.totalFeesPaid.toFixed(2)}（佣金+印花税+过户费），交易频率偏高，注意磨损成本。`);
    }
  }

  const tradesRows =
    stats.trades.length > 0
      ? stats.trades
          .map(
            (t) => `
          <tr>
            <td>${t.id}</td>
            <td>${t.timestamp}</td>
            <td class="${t.side === 'BUY' ? 'text-up' : 'text-down'}">${t.side === 'BUY' ? '买入' : '卖出'}</td>
            <td>¥${t.price.toFixed(2)}</td>
            <td class="muted-text">¥${t.barRange[0].toFixed(2)}~${t.barRange[1].toFixed(2)}</td>
            <td>${t.shares}</td>
            <td>¥${t.amount.toFixed(2)}</td>
            <td>¥${t.totalFee.toFixed(2)} <span class="muted-text">(滑点${t.slippageBps}bp)</span></td>
            <td class="${t.realizedPnl === null ? 'muted-text' : clsPnl(t.realizedPnl)}">
              ${t.realizedPnl === null ? '--' : `${fmtMoney(t.realizedPnl)} (${t.realizedPnlPct}%)`}
            </td>
          </tr>
        `
          )
          .join('')
      : `<tr><td colspan="9" class="muted-text" style="text-align:center;padding:16px;">暂无成交记录</td></tr>`;

  containerEl.innerHTML = `
    <div class="modal-header">
      <h3>${isFinal ? '🏆 最终结算与完整复盘报告' : '📊 阶段复盘总结（截至当前进度）'}</h3>
      <span class="badge badge-neutral">${stockMeta.name} (${stockMeta.symbol}) · ${dateRangeLabel}</span>
    </div>

    <div class="summary-grid summary-grid-4">
      <div class="stat-box">
        <div class="stat-label">最终总资产</div>
        <div class="stat-val">¥${stats.totalAssets.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">总盈亏 / 收益率</div>
        <div class="stat-val ${clsPnl(stats.totalPnl)}">${fmtMoney(stats.totalPnl)} (${stats.returnPct >= 0 ? '+' : ''}${stats.returnPct}%)</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">同期持股 / 超额收益</div>
        <div class="stat-val ${clsPnl(stats.excessReturnPct)}">${stats.buyAndHoldPct >= 0 ? '+' : ''}${stats.buyAndHoldPct}% / ${stats.excessReturnPct >= 0 ? '+' : ''}${stats.excessReturnPct}%</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">最大回撤</div>
        <div class="stat-val text-down">-${stats.maxDrawdownPct}%</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">卖出胜率 (${stats.winCount}胜/${stats.loseCount}负)</div>
        <div class="stat-val">${stats.winRatePct}%</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">盈亏比</div>
        <div class="stat-val">${stats.profitLossRatio}</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">总成交笔数 (买/卖)</div>
        <div class="stat-val">${stats.totalTradesCount} (${stats.buyCount}/${stats.sellCount})</div>
      </div>
      <div class="stat-box">
        <div class="stat-label">累计手续费与印花税</div>
        <div class="stat-val">¥${stats.totalFeesPaid.toFixed(2)}</div>
      </div>
    </div>

    <div class="equity-panel">
      <div class="section-sub">资金曲线 vs 个股同期涨跌幅（含买卖点标记）</div>
      <canvas id="settlementEquityCanvas" style="width:100%;height:210px;"></canvas>
    </div>

    <div class="review-notes">
      <div class="section-sub">复盘诊断</div>
      <ul>${diagnostics.map((d) => `<li>${d}</li>`).join('')}</ul>
    </div>

    ${isFinal && activeCampaign ? buildCampaignStageReviewHtml(activeCampaign, stats.trades, decisionLog) : ''}

    ${
      sessionNotes && sessionNotes.trim()
        ? `<div class="review-notes">
             <div class="section-sub">📝 我的本局复盘笔记</div>
             <pre style="white-space:pre-wrap;background:#0d1117;border:1px solid #243044;border-radius:6px;padding:10px;color:#e6edf3;font-family:inherit;font-size:12px;margin-bottom:12px;">${sessionNotes.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>
           </div>`
        : ''
    }

    <div class="trades-table-wrap">
      <div class="section-sub">每笔成交明细（均按真实分时 K 线可成交区间 + 滑点模拟）</div>
      <table class="data-table">
        <thead>
          <tr>
            <th>编号</th>
            <th>成交时间</th>
            <th>方向</th>
            <th>成交价</th>
            <th>当根K线区间</th>
            <th>股数</th>
            <th>成交额</th>
            <th>费用/滑点</th>
            <th>平仓盈亏</th>
          </tr>
        </thead>
        <tbody>${tradesRows}</tbody>
      </table>
    </div>

    <div class="modal-actions">
      ${
        isFinal
          ? `<button class="btn btn-primary" data-action="back-lobby">返回选股大厅，开启新局</button>
             <button class="btn btn-secondary" data-action="close-modal">留在此页查看图表</button>`
          : `<button class="btn btn-primary" data-action="close-modal">关闭总结，继续复盘</button>`
      }
    </div>
  `;

  // 渲染资金曲线 Canvas
  requestAnimationFrame(() => {
    const canvas = containerEl.querySelector('#settlementEquityCanvas');
    if (canvas) {
      renderEquityCurveCanvas(canvas, stats.equityCurve, stats.trades);
    }
  });
}
