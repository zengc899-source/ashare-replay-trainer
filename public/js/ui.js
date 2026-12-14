/**
 * UI 渲染与交互辅助模块 (ui.js)
 */

export function showToast(message, type = 'info', durationMs = 3600) {
  const container = document.getElementById('toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.classList.add('toast-hide');
    setTimeout(() => el.remove(), 300);
  }, durationMs);
}

export function renderStockLobbyGrid(container, stocks, selectedCode, onSelect, onRefresh) {
  container.innerHTML = '';
  for (const s of stocks) {
    const card = document.createElement('div');
    card.className = `stock-card ${s.code === selectedCode ? 'selected' : ''} ${!s.cached ? 'uncached' : ''}`;

    const dailyText = s.cached && s.dailyRange.length === 2
      ? `日线 ${s.dailyCount} 条 (${s.dailyRange[0]} ~ ${s.dailyRange[1]})`
      : '尚无本地日线缓存';
    const intradayText = s.cached && s.intradayDaysCount > 0
      ? `${s.intradayLabel}：${s.intradayDaysCount} 个交易日 (${s.intradayRange[0]} ~ ${s.intradayRange[1]})`
      : '暂无本地分时缓存（可联网更新）';

    const capBadge = s.capTier
      ? `<span class="badge badge-rumor" style="margin-left:4px;">${s.capTier}</span>`
      : '';

    card.innerHTML = `
      <div class="stock-card-top">
        <div>
          <span class="stock-name">${s.name}</span>
          <span class="stock-code">${s.symbol}</span>
          ${capBadge}
        </div>
        <span class="badge ${s.limitPct >= 0.2 ? 'badge-20cm' : 'badge-10cm'}">${s.board} ±${Math.round(s.limitPct * 100)}%</span>
      </div>
      <div class="stock-industry">${s.industry} · ${s.description}</div>
      <div class="stock-meta-line">${dailyText}</div>
      <div class="stock-meta-line">${intradayText}</div>
      <div class="stock-card-footer">
        <span class="muted-text">${s.cached ? `来源：${s.source}` : '需联网拉取真实数据'}</span>
        <button class="btn-mini" data-refresh="${s.code}" title="联网更新该股真实历史数据">↻ 联网更新</button>
      </div>
    `;

    card.addEventListener('click', (e) => {
      if (e.target.closest('[data-refresh]')) return;
      onSelect(s.code);
    });

    const refreshBtn = card.querySelector('[data-refresh]');
    refreshBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      onRefresh(s.code, refreshBtn);
    });

    container.appendChild(card);
  }
}

export function renderEventFeed(container, events, currentDate) {
  if (!events || events.length === 0) {
    container.innerHTML = `<div class="muted-text" style="padding:12px;">截至当前时间暂无已揭晓的收录事件。</div>`;
    return;
  }

  container.innerHTML = events
    .slice(0, 30)
    .map((e) => {
      const isToday = e.publishDate === currentDate;
      const badgeCls = e.isRumor
        ? 'badge-rumor'
        : e.category === '利好'
          ? 'badge-bull'
          : e.category === '利空'
            ? 'badge-bear'
            : 'badge-neutral';
      const phaseTag = e.phase === 'pre_market' ? '盘前揭晓' : '盘中突发';
      return `
        <div class="event-item ${isToday ? 'event-today' : ''} ${e.isRumor ? 'event-rumor' : ''}">
          <div class="event-item-head">
            <span class="badge ${badgeCls}">${e.category}</span>
            <span class="event-time">${e.publishDate} ${e.publishTime} · ${phaseTag}</span>
          </div>
          <div class="event-title">${e.title}</div>
          <div class="event-summary">${e.summary}</div>
          <div class="event-footer">
            <span class="muted-text">披露：${e.actualDisclosure || e.publishDate}</span>
            <a href="${e.sourceUrl}" target="_blank" rel="noopener noreferrer" class="event-link">${e.sourceName} ↗</a>
          </div>
        </div>
      `;
    })
    .join('');
}

export function renderTradesMiniLog(container, trades) {
  if (!trades || trades.length === 0) {
    container.innerHTML = `<div class="muted-text" style="padding:10px;">本局尚无模拟成交记录。</div>`;
    return;
  }
  container.innerHTML = trades
    .slice()
    .reverse()
    .slice(0, 20)
    .map(
      (t) => `
      <div class="trade-log-row">
        <div>
          <span class="badge ${t.side === 'BUY' ? 'badge-bull' : 'badge-bear'}">${t.side === 'BUY' ? '买' : '卖'}</span>
          <strong>¥${t.price.toFixed(2)}</strong> × ${t.shares}股
        </div>
        <div class="muted-text">${t.timestamp} · 费¥${t.totalFee.toFixed(2)}</div>
      </div>
    `
    )
    .join('');
}

export function openModal(html, onBindActions) {
  const overlay = document.getElementById('modalOverlay');
  const box = document.getElementById('modalContent');
  box.innerHTML = html;
  overlay.classList.add('open');
  if (onBindActions) onBindActions(box);
}

export function closeModal() {
  const overlay = document.getElementById('modalOverlay');
  overlay.classList.remove('open');
}
