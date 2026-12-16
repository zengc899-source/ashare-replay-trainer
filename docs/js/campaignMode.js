/**
 * 沉浸式深度复盘专题模块 (campaignMode.js)
 * 职责：
 * 1. 渲染选股大厅顶部的「沉浸式深度复盘专题」卡片；
 * 2. 渲染《战前投研档案》（严格站在开局日视角，绝不剧透未来）；
 * 3. 管理盘中/盘前「关键拐点决策思考卡」的精确时间触发与去重；
 * 4. 在最终结算报告中生成「四阶段操作 vs 机构逻辑对照」深度复盘模块。
 */

export class CampaignTracker {
  constructor(campaign) {
    this.campaign = campaign;
    this.triggeredCheckpointIds = new Set();
  }

  /**
   * 检查当前回放时刻是否恰好命中未触发过的决策思考卡。
   */
  checkCheckpoint(currentDate, currentTime, dayPhase) {
    if (!this.campaign || !Array.isArray(this.campaign.checkpoints)) return null;
    for (const cp of this.campaign.checkpoints) {
      if (this.triggeredCheckpointIds.has(cp.id)) continue;
      if (cp.date !== currentDate) continue;

      if (cp.phase === 'pre_market' && dayPhase === 'pre_market') {
        this.triggeredCheckpointIds.add(cp.id);
        return cp;
      }
      if (cp.phase === 'intraday' && dayPhase === 'intraday' && currentTime && cp.time && currentTime >= cp.time) {
        this.triggeredCheckpointIds.add(cp.id);
        return cp;
      }
    }
    return null;
  }
}

export function renderCampaignCards(container, campaigns, onOpenBriefing) {
  if (!container) return;
  if (!campaigns || campaigns.length === 0) {
    container.innerHTML = '';
    return;
  }
  container.innerHTML = '';
  for (const c of campaigns) {
    const card = document.createElement('div');
    card.className = 'campaign-card';
    card.innerHTML = `
      <div class="campaign-card-top">
        <span class="badge badge-campaign">${c.badge}</span>
        <span class="badge ${c.board.includes('20%') ? 'badge-20cm' : 'badge-10cm'}">${c.board}</span>
      </div>
      <h3 class="campaign-title">${c.title}</h3>
      <p class="campaign-subtitle">${c.subtitle}</p>
      <div class="campaign-meta-row">
        <span>📅 经典战役：<strong>${c.startDate} ~ ${c.endDate}</strong></span>
        <span>🧠 含 ${c.checkpoints.length} 个关键决策思考卡 · ${c.campaignEvents.length} 条精选真实事件</span>
      </div>
      <ul class="campaign-highlights">
        ${c.highlights.map((h) => `<li>✓ ${h}</li>`).join('')}
      </ul>
      <div class="campaign-card-actions">
        <button class="btn btn-primary" data-campaign-id="${c.id}">📖 阅读战前投研档案 & 开启沉浸实战</button>
      </div>
    `;
    card.querySelector('[data-campaign-id]').addEventListener('click', () => onOpenBriefing(c));
    container.appendChild(card);
  }
}

export function buildPreBriefingModalHtml(campaign, isInSession = false) {
  const b = campaign.preBriefing;
  return `
    <div class="modal-header">
      <div>
        <span class="badge badge-campaign">${campaign.badge}</span>
        <h3 style="margin-top:6px;">📋 战前投研档案：${campaign.name} (${campaign.symbol})</h3>
      </div>
      <span class="muted-text">${b.asOfDate}</span>
    </div>

    <div class="dossier-block">
      <div class="section-sub">一、公司定位与核心护城河</div>
      <p class="dossier-text">${b.companyProfile}</p>
    </div>

    <div class="dossier-block">
      <div class="section-sub">二、截至开局日的关键财务与基本面快照</div>
      <div class="summary-grid">
        ${b.financialSnapshot
          .map(
            (item) => `
          <div class="stat-box">
            <div class="stat-label">${item.label}</div>
            <div class="dossier-val">${item.value}</div>
          </div>`
          )
          .join('')}
      </div>
    </div>

    <div class="dossier-two-col">
      <div class="dossier-col bull-col">
        <div class="section-sub text-up">三、当时多头核心逻辑（看涨理由）</div>
        <ul>${b.bullThesis.map((t) => `<li>${t}</li>`).join('')}</ul>
      </div>
      <div class="dossier-col bear-col">
        <div class="section-sub text-down">四、当时空头核心担忧（潜在风险）</div>
        <ul>${b.bearThesis.map((t) => `<li>${t}</li>`).join('')}</ul>
      </div>
    </div>

    <div class="dossier-block">
      <div class="section-sub">五、本专题 3 大实战训练目标</div>
      <ul class="goals-list">${b.trainingGoals.map((g) => `<li>🎯 ${g}</li>`).join('')}</ul>
    </div>

    <div class="modal-actions">
      ${
        isInSession
          ? `<button class="btn btn-primary" data-action="close-modal">继续沉浸实战</button>`
          : `<button class="btn btn-secondary" data-action="close-modal">暂不进入</button>
             <button class="btn btn-primary btn-lg" data-action="launch-campaign">🚀 我已读懂基本面，进入沉浸式战役 (${campaign.startDate} 起)</button>`
      }
    </div>
  `;
}

export function buildCheckpointModalHtml(campaign, cp, currentPrice) {
  return `
    <div class="modal-header">
      <div>
        <span class="badge badge-campaign">🧠 关键拐点自动暂停 · ${campaign.name}</span>
        <h3 style="margin-top:6px;">${cp.title}</h3>
      </div>
      <span class="mono muted-text">${cp.date} ${cp.time || '盘前'} · 现价 ¥${Number(currentPrice || 0).toFixed(2)}</span>
    </div>

    <div class="checkpoint-question-box">
      <div class="cp-q-label">实战灵魂拷问：</div>
      <div class="cp-q-text">${cp.question}</div>
    </div>

    <div class="dossier-block">
      <div class="section-sub">决策前建议核对的盘面与逻辑清单（不含未来剧透）：</div>
      <ul class="goals-list">${cp.checklist.map((item) => `<li>▸ ${item}</li>`).join('')}</ul>
    </div>

    <div class="modal-actions">
      <button class="btn btn-primary" data-action="cp-decide">暂停思考并回到盘面决策（可下单/看K线）</button>
      <button class="btn btn-secondary" data-action="cp-continue">已想清楚，继续播放 ▶</button>
    </div>
  `;
}

export function buildCampaignStageReviewHtml(campaign, trades) {
  if (!campaign || !Array.isArray(campaign.reviewStages)) return '';
  const stagesHtml = campaign.reviewStages
    .map((st) => {
      const stageTrades = (trades || []).filter((t) => t.date >= st.startDate && t.date <= st.endDate);
      const buys = stageTrades.filter((t) => t.side === 'BUY');
      const sells = stageTrades.filter((t) => t.side === 'SELL');
      const userActionText =
        stageTrades.length === 0
          ? '本阶段无成交（空仓观望或持股不动）'
          : `本阶段共操作 ${stageTrades.length} 笔：买入 ${buys.length} 笔${buys.length ? `（均价 ¥${(buys.reduce((a, b) => a + b.price, 0) / buys.length).toFixed(2)}）` : ''}，卖出 ${sells.length} 笔${sells.length ? `（均价 ¥${(sells.reduce((a, b) => a + b.price, 0) / sells.length).toFixed(2)}）` : ''}`;

      return `
        <div class="stage-review-card">
          <div class="stage-review-head">
            <strong>${st.name}</strong>
            <span class="mono muted-text">${st.startDate} ~ ${st.endDate}</span>
          </div>
          <div class="stage-user-action">你的操作轨迹：<strong>${userActionText}</strong></div>
          <div class="stage-expert-insight"><strong>🎓 机构/实战复盘逻辑：</strong>${st.expertInsight}</div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="campaign-review-section">
      <div class="section-sub">🎓 专题深度复盘：四阶段你的操作 vs 市场核心博弈逻辑</div>
      ${stagesHtml}
    </div>
  `;
}
