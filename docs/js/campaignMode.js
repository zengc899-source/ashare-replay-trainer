/**
 * 沉浸式深度复盘专题 & 引导式思考学习模块 (campaignMode.js)
 * 职责：
 * 1. 渲染选股大厅顶部的「沉浸式深度复盘专题」卡片；
 * 2. 渲染《战前投研档案》（严格站在开局日视角，绝不剧透未来）；
 * 3. 管理「苏格拉底引导式思考卡」：先让你判断“该不该买”，再即时给出思维拆解与可迁移投资心法（仍不剧透未来走势）；
 * 4. 在最终结算报告中生成「引导式决策思维成绩单」+「四阶段操作 vs 机构逻辑对照」。
 */

import { computeMA, computeMACD } from './marketData.js?v=1797415708';

/**
 * 纯因果实时日线结构教练分析（仅使用截至当前时刻的 visibleDailyBars，绝不剧透未来）。
 * 从「均线趋势、偏离乖离率、量比、MACD动量」4个维度给出大白话买入评估教学。
 */
export function analyzeDailyStructure(visibleDailyBars) {
  if (!visibleDailyBars || visibleDailyBars.length < 20) {
    return null;
  }
  const n = visibleDailyBars.length;
  const last = visibleDailyBars[n - 1];
  const prev = visibleDailyBars[n - 2];
  const ma = computeMA(visibleDailyBars, [5, 10, 20, 60]);
  const macd = computeMACD(visibleDailyBars);

  const ma5 = ma[5][n - 1];
  const ma20 = ma[20][n - 1];
  const ma60 = ma[60][n - 1];
  const dif = macd.dif[n - 1];
  const dea = macd.dea[n - 1];
  const hist = macd.hist[n - 1];

  // 近 5 日均量（不含今日进行中，或取前 5 日）
  const volSlice = visibleDailyBars.slice(Math.max(0, n - 6), n - 1);
  const avgVol5 = volSlice.length ? volSlice.reduce((a, b) => a + (b.volume || 0), 0) / volSlice.length : 0;
  const volRatio = avgVol5 > 0 ? Number((last.volume / avgVol5).toFixed(2)) : 1;

  const bias20 = ma20 ? Number((((last.close - ma20) / ma20) * 100).toFixed(2)) : 0;
  const dayChg = prev && prev.close ? Number((((last.close - prev.close) / prev.close) * 100).toFixed(2)) : 0;

  // 1. 趋势结构判断
  let trendLabel = '均线震荡交织';
  let trendLevel = 'neutral';
  if (ma5 && ma20 && ma60) {
    if (last.close > ma5 && ma5 > ma20 && ma20 > ma60) {
      trendLabel = '标准多头排列（强势趋势）';
      trendLevel = 'bull';
    } else if (last.close < ma5 && ma5 < ma20 && ma20 < ma60) {
      trendLabel = '空头排列压制（弱势下跌）';
      trendLevel = 'bear';
    } else if (last.close >= ma20 && last.close >= ma60) {
      trendLabel = '站上 20/60 日线（偏强震荡）';
      trendLevel = 'bull';
    } else if (last.close < ma20 && last.close >= ma60) {
      trendLabel = '跌破 20 日线回踩 60 日线';
      trendLevel = 'neutral';
    } else {
      trendLabel = '位于 60 日生命线下方（偏弱）';
      trendLevel = 'bear';
    }
  }

  // 2. 量能解读
  let volLabel = `量比 ${volRatio}x（平量）`;
  if (volRatio >= 2.0) volLabel = `量比 ${volRatio}x（显著放量/资金异动）`;
  else if (volRatio >= 1.35) volLabel = `量比 ${volRatio}x（温和放量）`;
  else if (volRatio <= 0.7) volLabel = `量比 ${volRatio}x（明显缩量/观望）`;

  // 3. MACD 动量
  let macdLabel = 'MACD 走平';
  if (dif !== null && dea !== null) {
    if (dif > dea && dif > 0) macdLabel = 'MACD 水上多头（动量强）';
    else if (dif > dea && dif <= 0) macdLabel = 'MACD 水下金叉（反弹修复）';
    else if (dif <= dea && dif > 0) macdLabel = 'MACD 高位死叉（防回撤）';
    else macdLabel = 'MACD 水下空头（弱势）';
  }

  // 4. 综合「该不该买」教学提示（纯客观技术结构，绝非荐股）
  let advice = '当前处于震荡整理区，建议结合基本面事件与箱体上下沿耐心等待明确放量方向。';
  if (bias20 >= 12) {
    advice = `⚠️ 现价高于 20 日均线 +${bias20}%，短期乖离率偏大！此时追买赔率偏低，容易买在短期情绪高点，更适合等待回踩均线或分批止盈。`;
  } else if (trendLevel === 'bull' && volRatio >= 1.35 && dayChg > 0 && bias20 >= 0 && bias20 <= 8) {
    advice = `✅ 日线趋势偏强 + 放量上攻 + 偏离 20 日线仅 +${bias20}%（位置尚未过度透支），属于较典型的右侧顺势观察区，可结合事件逻辑评估是否分批参与。`;
  } else if (trendLevel === 'bull' && bias20 >= -2 && bias20 <= 2.5 && volRatio <= 0.9) {
    advice = `💡 多头格局下缩量回踩 20 日均线（偏离 ${bias20}%），属于经典“趋势回踩测试支撑”位置，重点观察明日能否放量企稳。`;
  } else if (trendLevel === 'bear' && bias20 <= -8) {
    advice = `🧭 股价显著低于 20 日线（${bias20}%），处于超跌弱势区：切忌下跌放量中盲目接飞刀，耐心等待缩量止跌 + 阳线站回 5/20 日线再评估左侧/右侧机会。`;
  } else if (trendLevel === 'bear') {
    advice = `🛡️ 日线均线呈空头压制（偏离 MA20 ${bias20}%），弱势环境下管住手、轻仓观望往往比频繁抄底胜率更高。`;
  }

  return {
    date: last.date,
    close: last.close,
    ma5,
    ma20,
    ma60,
    bias20,
    volRatio,
    trendLabel,
    trendLevel,
    volLabel,
    macdLabel,
    advice,
  };
}

export class CampaignTracker {
  constructor(campaign) {
    this.campaign = campaign;
    this.triggeredCheckpointIds = new Set();
    this.decisionLog = []; // [{ id, title, date, chosenKey, chosenLabel, tag, level, userReason, corePrinciple }]
  }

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

  recordDecision(cp, opt, userReason = '') {
    const existingIdx = this.decisionLog.findIndex((d) => d.id === cp.id);
    const entry = {
      id: cp.id,
      date: cp.date,
      title: cp.title,
      chosenKey: opt.key,
      chosenLabel: opt.label,
      tag: opt.tag,
      level: opt.level,
      userReason: (userReason || '').trim(),
      corePrinciple: cp.corePrinciple || '',
    };
    if (existingIdx >= 0) this.decisionLog[existingIdx] = entry;
    else this.decisionLog.push(entry);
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
        <span>🎓 含 ${c.checkpoints.length} 关引导式「该不该买」思维课 · ${c.campaignEvents.length} 条真实事件</span>
      </div>
      <ul class="campaign-highlights">
        ${c.highlights.map((h) => `<li>✓ ${h}</li>`).join('')}
      </ul>
      <div class="campaign-card-actions">
        <button class="btn btn-primary" data-campaign-id="${c.id}">📖 阅读战前投研档案 & 开启引导式学习</button>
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

    ${
      b.dailyStructure
        ? `<div class="dossier-block">
             <div class="section-sub">二(续)、开局日线技术结构与关键支撑/压力位（真实前复权价 · 绝无剧透）</div>
             <p class="dossier-text" style="margin-bottom:8px;">${b.dailyStructure.summary}</p>
             <div class="summary-grid">
               ${b.dailyStructure.keyLevels
                 .map(
                   (lv) => `
                 <div class="stat-box">
                   <div class="stat-label">${lv.label}</div>
                   <div class="dossier-val">${lv.value}</div>
                 </div>`
                 )
                 .join('')}
             </div>
           </div>`
        : ''
    }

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
      <div class="section-sub">五、本专题引导式学习目标（重点训练“该不该买”的思考框架，买卖面板可自由配合实战）</div>
      <ul class="goals-list">${b.trainingGoals.map((g) => `<li>🎯 ${g}</li>`).join('')}</ul>
    </div>

    <div class="modal-actions">
      ${
        isInSession
          ? `<button class="btn btn-primary" data-action="close-modal">继续引导式实战</button>`
          : `<button class="btn btn-secondary" data-action="close-modal">暂不进入</button>
             <button class="btn btn-primary btn-lg" data-action="launch-campaign">🚀 我已读懂基本面，开启引导式学习 (${campaign.startDate} 起)</button>`
      }
    </div>
  `;
}

export function buildCheckpointModalHtml(campaign, cp, currentPrice) {
  const optionsHtml = (cp.options || [])
    .map(
      (opt) => `
      <button type="button" class="guided-option-btn" data-opt-key="${opt.key}">
        <span class="opt-text">${opt.label}</span>
      </button>`
    )
    .join('');

  return `
    <div class="modal-header">
      <div>
        <span class="badge badge-campaign">🎓 引导式思考课 · ${campaign.name}</span>
        <h3 style="margin-top:6px;">${cp.title}</h3>
      </div>
      <span class="mono muted-text">${cp.date} ${cp.time || '盘前'} · 现价 ¥${Number(currentPrice || 0).toFixed(2)}</span>
    </div>

    <div class="checkpoint-question-box">
      <div class="cp-q-label">第一步：请先站在当下，独立思考“现在该不该买”</div>
      <div class="cp-q-text">${cp.question}</div>
    </div>

    <div class="dossier-block">
      <div class="section-sub">第二步：选择最接近你真实想法的判断（选完立即弹出导师思维拆解，绝不剧透未来涨跌）：</div>
      <div class="guided-options-list">${optionsHtml}</div>
      <div style="margin-top:8px;">
        <input id="cpUserReasonInput" type="text" class="search-input" style="width:100%;" placeholder="（可选）用一句话记下你自己的判断理由，将存入最终学习报告..." />
      </div>
    </div>

    <div id="cpMentorFeedbackArea" class="mentor-feedback-area" style="display:none;"></div>

    <div class="dossier-block" style="margin-top:10px;">
      <div class="section-sub">核对清单（可回到盘面结合 K 线与大盘验证）：</div>
      <ul class="goals-list">${(cp.checklist || []).map((item) => `<li>▸ ${item}</li>`).join('')}</ul>
    </div>

    <div class="modal-actions">
      <button class="btn btn-primary" data-action="cp-decide">回到盘面观察 / 模拟下单</button>
      <button class="btn btn-secondary" data-action="cp-continue">继续播放行情 ▶</button>
    </div>
  `;
}

export function bindCheckpointInteractive(box, cp, tracker) {
  const feedbackEl = box.querySelector('#cpMentorFeedbackArea');
  const reasonInput = box.querySelector('#cpUserReasonInput');
  const buttons = box.querySelectorAll('.guided-option-btn');

  buttons.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.optKey;
      const opt = (cp.options || []).find((o) => o.key === key);
      if (!opt) return;

      buttons.forEach((b) => b.classList.remove('selected', 'opt-good', 'opt-mid', 'opt-warn'));
      btn.classList.add('selected', `opt-${opt.level || 'mid'}`);

      if (tracker) {
        tracker.recordDecision(cp, opt, reasonInput?.value || '');
      }

      if (feedbackEl) {
        feedbackEl.style.display = 'block';
        feedbackEl.className = `mentor-feedback-area fb-${opt.level || 'mid'}`;
        feedbackEl.innerHTML = `
          <div class="fb-head">
            <span class="badge ${opt.level === 'good' ? 'badge-10cm' : opt.level === 'warn' ? 'badge-bull' : 'badge-rumor'}">你的思路画像：${opt.tag}</span>
          </div>
          <div class="fb-body">${opt.feedback}</div>
          <div class="fb-principle"><strong>🎓 本节点核心心法：</strong>${cp.corePrinciple || ''}</div>
          <div class="fb-watch"><strong>👀 回到盘面重点观察：</strong>${cp.watchNext || ''}</div>
        `;
      }
    });
  });

  reasonInput?.addEventListener('input', () => {
    const selectedBtn = box.querySelector('.guided-option-btn.selected');
    if (selectedBtn && tracker) {
      const opt = (cp.options || []).find((o) => o.key === selectedBtn.dataset.optKey);
      if (opt) tracker.recordDecision(cp, opt, reasonInput.value);
    }
  });
}

export function buildCampaignStageReviewHtml(campaign, trades, decisionLog = []) {
  if (!campaign) return '';

  // 1. 引导式决策思维成绩单
  const totalCps = (campaign.checkpoints || []).length;
  const answered = decisionLog || [];
  const goodCount = answered.filter((d) => d.level === 'good').length;
  const decisionHtml =
    answered.length > 0
      ? answered
          .map(
            (d) => `
          <div class="stage-review-card" style="border-left-color:${d.level === 'good' ? '#38bdf8' : d.level === 'warn' ? '#ef4444' : '#f59e0b'};">
            <div class="stage-review-head">
              <strong>${d.title}</strong>
              <span class="badge ${d.level === 'good' ? 'badge-10cm' : d.level === 'warn' ? 'badge-bull' : 'badge-rumor'}">${d.tag}</span>
            </div>
            <div class="stage-user-action">你的选择：${d.chosenLabel}</div>
            ${d.userReason ? `<div class="muted-text" style="margin-bottom:4px;">你的笔记：${d.userReason.replace(/</g, '&lt;')}</div>` : ''}
            <div class="stage-expert-insight"><strong>🎓 复盘心法：</strong>${d.corePrinciple}</div>
          </div>`
          )
          .join('')
      : `<div class="muted-text" style="margin-bottom:10px;">本次尚未完成引导式思考题，推进到历史关键拐点时系统会自动弹出引导思考课。</div>`;

  // 2. 四阶段机构博弈逻辑对照
  const stagesHtml = (campaign.reviewStages || [])
    .map((st) => {
      const stageTrades = (trades || []).filter((t) => t.date >= st.startDate && t.date <= st.endDate);
      const buys = stageTrades.filter((t) => t.side === 'BUY');
      const sells = stageTrades.filter((t) => t.side === 'SELL');
      const userActionText =
        stageTrades.length === 0
          ? '本阶段无模拟成交（纯观察学习或持股不动）'
          : `本阶段共操作 ${stageTrades.length} 笔：买入 ${buys.length} 笔${buys.length ? `（均价 ¥${(buys.reduce((a, b) => a + b.price, 0) / buys.length).toFixed(2)}）` : ''}，卖出 ${sells.length} 笔${sells.length ? `（均价 ¥${(sells.reduce((a, b) => a + b.price, 0) / sells.length).toFixed(2)}）` : ''}`;

      return `
        <div class="stage-review-card">
          <div class="stage-review-head">
            <strong>${st.name}</strong>
            <span class="mono muted-text">${st.startDate} ~ ${st.endDate}</span>
          </div>
          <div class="stage-user-action">你的实战记录：<strong>${userActionText}</strong></div>
          <div class="stage-expert-insight"><strong>🎓 机构/实战复盘逻辑：</strong>${st.expertInsight}</div>
        </div>
      `;
    })
    .join('');

  return `
    <div class="campaign-review-section">
      <div class="section-sub">🧠 引导式思维学习成绩单（已完成 ${answered.length}/${totalCps} 关 · 理性框架匹配 ${goodCount} 关）</div>
      ${decisionHtml}
      <div class="section-sub" style="margin-top:14px;">🎓 专题深度复盘：四阶段市场核心博弈逻辑对照</div>
      ${stagesHtml}
    </div>
  `;
}
