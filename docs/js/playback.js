/**
 * 播放控制模块 (playback.js)
 * 职责：
 * 1. 管理按交易日与分时（5分钟/1分钟）自动推进；
 * 2. 支持 1x / 5x / 20x / 60x 播放倍速、暂停、前进、后退、进度拖动；
 * 3. 维护 maxReached 边界：允许回看已播放的当日走势，但严禁偷看未来，且向交易模块暴露 isAtFrontier() 防止回到过去补单；
 * 4. 真实处理缺失分时数据的交易日（绝不补假线，明确进入日线步进提示模式）。
 */

const PHASE_ORDER = { pre_market: 0, intraday: 1, day_end: 2 };

export const SPEED_INTERVAL_MS = {
  1: 1200,
  5: 280,
  20: 75,
  60: 25,
};

export class PlaybackController {
  constructor(stockData, options = {}) {
    this.stockData = stockData;
    this.daily = stockData.daily || [];
    this.intradayByDate = stockData.intradayByDate || {};

    this.startDateIndex = options.startDateIndex ?? 0;
    this.endDateIndex = options.endDateIndex ?? Math.max(0, this.daily.length - 1);

    this.currentDateIndex = this.startDateIndex;
    this.dayPhase = 'pre_market'; // 'pre_market' | 'intraday' | 'day_end'
    this.intradayIndex = -1; // -1 表示尚未播放当日第 1 根分时

    this.speed = 5;
    this.isPlaying = false;
    this._timer = null;

    // 已揭晓的最远时间边界，防止偷看未来与回到过去补单
    this.maxReached = {
      dateIndex: this.currentDateIndex,
      phase: 'pre_market',
      intradayIndex: -1,
    };

    this.listeners = new Set();
  }

  onChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  _emit(eventType = 'tick') {
    const state = this.getState();
    for (const fn of this.listeners) {
      fn(state, eventType);
    }
  }

  _comparePos(a, b) {
    if (a.dateIndex !== b.dateIndex) return a.dateIndex - b.dateIndex;
    const pa = PHASE_ORDER[a.phase];
    const pb = PHASE_ORDER[b.phase];
    if (pa !== pb) return pa - pb;
    return a.intradayIndex - b.intradayIndex;
  }

  _updateMaxReached() {
    const cur = {
      dateIndex: this.currentDateIndex,
      phase: this.dayPhase,
      intradayIndex: this.intradayIndex,
    };
    if (this._comparePos(cur, this.maxReached) > 0) {
      this.maxReached = { ...cur };
    }
  }

  getCurrentDate() {
    return this.daily[this.currentDateIndex]?.date || '';
  }

  getCurrentDailyBar() {
    return this.daily[this.currentDateIndex] || null;
  }

  getPrevDailyBar() {
    return this.currentDateIndex > 0 ? this.daily[this.currentDateIndex - 1] : null;
  }

  getCurrentDayIntradayBars() {
    const d = this.getCurrentDate();
    return this.intradayByDate[d] || [];
  }

  hasIntradayForCurrentDay() {
    return this.getCurrentDayIntradayBars().length > 0;
  }

  getVisibleIntradayBars() {
    const all = this.getCurrentDayIntradayBars();
    if (this.dayPhase === 'pre_market' || this.intradayIndex < 0) return [];
    if (this.dayPhase === 'day_end') return all;
    return all.slice(0, this.intradayIndex + 1);
  }

  getCurrentBar() {
    const vis = this.getVisibleIntradayBars();
    if (vis.length > 0) return vis[vis.length - 1];
    return null;
  }

  getCurrentTimeLabel() {
    if (this.dayPhase === 'pre_market') return '09:15 (盘前)';
    if (this.dayPhase === 'day_end') return '15:00 (已收盘)';
    const bar = this.getCurrentBar();
    return bar ? bar.time : '09:30';
  }

  getCurrentTimestamp() {
    const d = this.getCurrentDate();
    if (this.dayPhase === 'pre_market') return `${d} 09:15`;
    if (this.dayPhase === 'day_end') return `${d} 15:00`;
    const bar = this.getCurrentBar();
    return bar ? `${d} ${bar.time}` : `${d} 09:30`;
  }

  /**
   * 仅当游标位于已揭晓的最前沿时才允许下单（严禁回到过去补单）。
   */
  isAtFrontier() {
    const cur = {
      dateIndex: this.currentDateIndex,
      phase: this.dayPhase,
      intradayIndex: this.intradayIndex,
    };
    return this._comparePos(cur, this.maxReached) === 0;
  }

  isSessionFinished() {
    return this.currentDateIndex >= this.endDateIndex && this.dayPhase === 'day_end';
  }

  getState() {
    const dayBars = this.getCurrentDayIntradayBars();
    const totalBars = dayBars.length;
    const progressPct =
      this.dayPhase === 'pre_market'
        ? 0
        : this.dayPhase === 'day_end'
          ? 100
          : totalBars > 0
            ? Math.round(((this.intradayIndex + 1) / totalBars) * 100)
            : 100;

    return {
      dateIndex: this.currentDateIndex,
      startDateIndex: this.startDateIndex,
      endDateIndex: this.endDateIndex,
      dayNumber: this.currentDateIndex - this.startDateIndex + 1,
      totalDays: this.endDateIndex - this.startDateIndex + 1,
      currentDate: this.getCurrentDate(),
      dayPhase: this.dayPhase,
      timeLabel: this.getCurrentTimeLabel(),
      timestamp: this.getCurrentTimestamp(),
      intradayIndex: this.intradayIndex,
      totalIntradayBars: totalBars,
      hasIntraday: totalBars > 0,
      progressPct,
      speed: this.speed,
      isPlaying: this.isPlaying,
      isAtFrontier: this.isAtFrontier(),
      isSessionFinished: this.isSessionFinished(),
      maxReached: { ...this.maxReached },
    };
  }

  setSpeed(speed) {
    if (!SPEED_INTERVAL_MS[speed]) return;
    this.speed = speed;
    if (this.isPlaying) {
      this._restartTimer();
    }
    this._emit('speed');
  }

  play() {
    if (this.isPlaying) return;
    if (this.dayPhase === 'day_end') {
      // 若当日已收盘，不自动跳过第二天，等待玩家明确点击「进入第二天」
      this._emit('day_end_prompt');
      return;
    }
    this.isPlaying = true;
    this._restartTimer();
    this._emit('play');
  }

  pause() {
    this.isPlaying = false;
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this._emit('pause');
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  _restartTimer() {
    if (this._timer) clearInterval(this._timer);
    this._timer = setInterval(() => {
      this.stepForward(true);
    }, SPEED_INTERVAL_MS[this.speed]);
  }

  /**
   * 向前推进 1 步（从盘前 -> 第 1 根真实分时 -> ... -> 收盘）。
   * 若当日缺少真实分时数据，绝不补线：从盘前直接提示并步进到收盘（日线模式）。
   */
  stepForward(fromTimer = false) {
    const dayBars = this.getCurrentDayIntradayBars();

    if (this.dayPhase === 'pre_market') {
      if (dayBars.length === 0) {
        // 无真实分时数据时直接进入日线收盘，绝不伪造分时
        this.dayPhase = 'day_end';
        this.intradayIndex = -1;
        this._updateMaxReached();
        this.pause();
        this._emit('day_end');
        return;
      }
      this.dayPhase = 'intraday';
      this.intradayIndex = 0;
      this._updateMaxReached();
      this._emit('tick');
      return;
    }

    if (this.dayPhase === 'intraday') {
      if (this.intradayIndex < dayBars.length - 1) {
        this.intradayIndex += 1;
        this._updateMaxReached();
        this._emit('tick');
        return;
      }
      // 走到当日最后一根分时后，触发当日结束
      this.dayPhase = 'day_end';
      this._updateMaxReached();
      this.pause();
      this._emit('day_end');
      return;
    }

    // day_end
    if (!fromTimer) {
      this._emit('day_end_prompt');
    } else {
      this.pause();
    }
  }

  /**
   * 向后回看 1 步（仅限当日已播放范围内回看，不影响 maxReached，不可在过去下单）。
   */
  stepBackward() {
    this.pause();
    const dayBars = this.getCurrentDayIntradayBars();
    if (this.dayPhase === 'day_end') {
      if (dayBars.length > 0) {
        this.dayPhase = 'intraday';
        this.intradayIndex = dayBars.length - 1;
        this._emit('rewind');
      } else {
        this.dayPhase = 'pre_market';
        this.intradayIndex = -1;
        this._emit('rewind');
      }
      return;
    }

    if (this.dayPhase === 'intraday') {
      if (this.intradayIndex > 0) {
        this.intradayIndex -= 1;
        this._emit('rewind');
      } else {
        this.dayPhase = 'pre_market';
        this.intradayIndex = -1;
        this._emit('rewind');
      }
    }
  }

  /**
   * 进度条拖动：
   * - 允许在当日范围内拖动：向前拖动会正常推进已揭晓边界，向后拖动仅回看（不可回到过去补单）。
   * - 若拖动到 100%，触发当日收盘。
   */
  seekDayProgress(barIndex) {
    this.pause();
    const dayBars = this.getCurrentDayIntradayBars();
    if (dayBars.length === 0) return;

    const clamped = Math.max(-1, Math.min(dayBars.length, Math.round(barIndex)));
    if (clamped < 0) {
      this.dayPhase = 'pre_market';
      this.intradayIndex = -1;
    } else if (clamped >= dayBars.length) {
      this.dayPhase = 'day_end';
      this.intradayIndex = dayBars.length - 1;
    } else {
      this.dayPhase = 'intraday';
      this.intradayIndex = clamped;
    }
    this._updateMaxReached();
    this._emit(this.dayPhase === 'day_end' ? 'day_end' : 'seek');
  }

  /**
   * 回到当前已揭晓的最前沿（方便回看后一键恢复可下单状态）。
   */
  jumpToFrontier() {
    this.pause();
    this.currentDateIndex = this.maxReached.dateIndex;
    this.dayPhase = this.maxReached.phase;
    this.intradayIndex = this.maxReached.intradayIndex;
    this._emit('seek');
  }

  /**
   * 玩家点击「进入第二天」后推进到下一个交易日的盘前。
   */
  enterNextDay() {
    this.pause();
    if (this.currentDateIndex >= this.endDateIndex) {
      this._emit('session_finished');
      return false;
    }
    this.currentDateIndex += 1;
    this.dayPhase = 'pre_market';
    this.intradayIndex = -1;
    this._updateMaxReached();
    this._emit('new_day');
    return true;
  }

  destroy() {
    this.pause();
    this.listeners.clear();
  }
}
