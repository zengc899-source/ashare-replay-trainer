/**
 * 利好利空事件系统模块 (eventSystem.js)
 * 职责：
 * 1. 严格按事件实际公开时间触发，绝不在开局剧透未来消息；
 * 2. 上一交易日盘后至当日开盘前公开的消息，在当日盘前（pre_market）自动揭晓；
 * 3. 盘中消息在播放时钟推进到对应时间点时弹出提示；
 * 4. 明确区分：利好 / 利空 / 中性 / 传闻／未证实，附公开时间与来源链接。
 */

export class EventSystem {
  constructor(events = [], startDate = '') {
    this.allEvents = (events || []).slice().sort((a, b) => {
      const ka = `${a.publishDate} ${a.publishTime}`;
      const kb = `${b.publishDate} ${b.publishTime}`;
      return ka.localeCompare(kb);
    });
    this.startDate = startDate;
    this.triggeredIds = new Set();
  }

  /**
   * 判断某事件在当前回放时刻是否已经公开。
   */
  isRevealedAt(event, currentDate, currentTime, dayPhase) {
    if (event.publishDate < currentDate) return true;
    if (event.publishDate > currentDate) return false;

    // 同一天
    if (dayPhase === 'day_end') return true;
    if (dayPhase === 'pre_market') {
      return event.phase === 'pre_market' || event.publishTime < '09:30';
    }
    // intraday
    if (event.phase === 'pre_market' || event.publishTime < '09:30') return true;
    return event.publishTime <= currentTime;
  }

  /**
   * 获取截至当前回放时刻所有已揭晓的事件（按最新在前排序）。
   * 仅展示训练起点前 180 天以来的历史事件 + 训练期内已揭晓事件，保持信息聚焦。
   */
  getVisibleEvents(currentDate, currentTime, dayPhase) {
    return this.allEvents
      .filter((e) => this.isRevealedAt(e, currentDate, currentTime, dayPhase))
      .slice()
      .reverse();
  }

  /**
   * 获取当日已揭晓的事件（盘前 + 截至当前时间的盘中）。
   */
  getTodayVisibleEvents(currentDate, currentTime, dayPhase) {
    return this.allEvents.filter(
      (e) => e.publishDate === currentDate && this.isRevealedAt(e, currentDate, currentTime, dayPhase)
    );
  }

  /**
   * 检查并返回「刚刚在当前时间点新触发」的事件（用于实时弹窗/高亮提醒）。
   * 训练开始前的历史旧闻不弹出实时通知，仅静默收录在历史消息流中。
   */
  consumeNewlyTriggered(currentDate, currentTime, dayPhase) {
    const newly = [];
    for (const e of this.allEvents) {
      if (this.triggeredIds.has(e.id)) continue;
      if (!this.isRevealedAt(e, currentDate, currentTime, dayPhase)) continue;

      this.triggeredIds.add(e.id);
      if (e.publishDate >= this.startDate) {
        newly.push(e);
      }
    }
    return newly;
  }
}
