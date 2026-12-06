/* 拾词 · 复习算法：简化 SM-2 + 短间隔再学习 + Lv1~Lv5 掌握度 */
window.ShiciReview = (function () {
  'use strict';

  const DAY = 24 * 60 * 60 * 1000;
  // v2.0 常规复习阶梯：1 天 → 3 天 → 7 天 → 15 天 → 30 天
  const LADDER_MS = [1 * DAY, 3 * DAY, 7 * DAY, 15 * DAY, 30 * DAY];
  const LADDER_LABELS = ['1 天', '3 天', '7 天', '15 天', '30 天'];
  // 「忘记」后的短间隔队列：20 分钟 → 1 小时（不走主阶梯，当天再练）
  const SHORT_INTERVALS = [20 * 60 * 1000, 60 * 60 * 1000];

  /** 成功次数 → 阶梯索引（0~4） */
  function stepOf(reps) { return Math.max(0, Math.min(LADDER_MS.length - 1, (reps || 1) - 1)); }
  /** 成功次数 → 掌握度：走完 30 天那一级后（第 6 次）标记已记住 */
  function levelOf(reps) { return reps >= 6 ? 5 : Math.min(4, Math.ceil((reps || 1) / 2)); }

  function round2(n) { return Math.round(n * 100) / 100; }
  function isNew(card) { return card.level === 0 && !card.firstStudiedAt; }
  function isMastered(card) { return card.level >= 5; }

  function isDue(card, now) {
    now = now || Date.now();
    if (isMastered(card)) return false;
    if (card.shortReviewAt > 0 && card.shortReviewAt <= now) return true;
    if (card.nextReview <= now) return true;
    if (isNew(card)) return true;
    return false;
  }

  function levelName(level) {
    if (level >= 5) return '已记住';
    if (level === 0) return '新词';
    return 'Lv.' + level;
  }

  function formatInterval(ms) {
    if (ms < 60 * 1000) return '不到 1 分钟';
    if (ms < 60 * 60 * 1000) return Math.max(1, Math.round(ms / 60000)) + ' 分钟后';
    if (ms < DAY) return Math.max(1, Math.round(ms / 3600000)) + ' 小时后';
    const days = Math.round(ms / DAY);
    return days + ' 天后';
  }

  function formatDate(ts) {
    if (!ts) return '—';
    const d = new Date(ts);
    const today = new Date();
    const isToday = d.toDateString() === today.toDateString();
    const time = String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    if (isToday) return '今天 ' + time;
    const tomorrow = new Date(today);
    tomorrow.setDate(tomorrow.getDate() + 1);
    if (d.toDateString() === tomorrow.toDateString()) return '明天 ' + time;
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  /** 计算某张卡按某档反馈后的结果，不修改原对象 */
  function computeNext(card, grade, now) {
    now = now || Date.now();
    const next = Object.assign({}, card);
    next.lastStudiedAt = now;
    if (!next.firstStudiedAt) next.firstStudiedAt = now;
    next.updatedAt = now;

    if (grade === 'again') {
      next.repetitions = 0;
      next.ease = Math.max(1.3, round2(next.ease - 0.2));
      next.level = Math.max(0, Math.min(4, next.level - 1));
      // 距上次短间隔太久则回到 20 分钟，否则升级到 1 小时
      if (!next.shortReviewAt || (now - next.shortReviewAt) > 2 * 60 * 60 * 1000) {
        next.shortStep = 0;
      } else {
        next.shortStep = Math.min(next.shortStep + 1, SHORT_INTERVALS.length - 1);
      }
      const delay = SHORT_INTERVALS[next.shortStep];
      next.shortReviewAt = now + delay;
      next.nextReview = next.shortReviewAt;
      next.interval = delay / DAY;
      return { card: next, delayMs: delay };
    }

    next.shortReviewAt = 0;
    next.shortStep = 0;

    if (grade === 'good') {
      next.repetitions += 1;
    } else if (grade === 'easy') {
      next.ease = Math.min(3.0, round2(next.ease + 0.15));
      // 「简单」跨两级，严格长于「一般」
      next.repetitions += 2;
    } else {
      return { card: next, delayMs: 0 };
    }

    const delay = LADDER_MS[stepOf(next.repetitions)];
    next.interval = delay / DAY;
    next.level = levelOf(next.repetitions);
    next.nextReview = now + delay;
    return { card: next, delayMs: delay };
  }

  function gradeCard(card, grade) {
    return computeNext(card, grade, Date.now()).card;
  }

  /** 预览三档反馈的下次复习时间 */
  function previewNext(card) {
    const now = Date.now();
    return {
      again: formatInterval(computeNext(card, 'again', now).delayMs),
      good: formatInterval(computeNext(card, 'good', now).delayMs),
      easy: formatInterval(computeNext(card, 'easy', now).delayMs)
    };
  }

  function todayStart() {
    const d = new Date();
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  }

  /**
   * 构建今日学习队列。
   * v2.8：顺序改为「最近加入的新词在前，到期复习在后」。
   * 优先级：新词（按加入时间倒序，最近的先学）> 短间隔到期 > 普通到期 > 未到期的未掌握卡。
   * 统计卡另有列表口径：dueCount = 实际待复习数；todayNewList = 今日新词（含今天已学的）。
   */
  function buildQueue(cards, settings) {
    const now = Date.now();
    const today = todayStart();
    const limit = Number(settings && settings.dailyLimit) || 0;
    // 今天已经第一次学过的新词（level 可能已 >0），今日新词列表里要保留显示
    const todayNewCards = cards.filter((c) => c.firstStudiedAt && c.firstStudiedAt >= today)
      .sort((a, b) => b.createdAt - a.createdAt);
    const todayNewCount = todayNewCards.length;

    const dueCards = [];
    const freshNew = [];
    const extraCards = [];

    cards.forEach((c) => {
      if (isMastered(c)) return;
      if (isNew(c)) { freshNew.push(c); return; }
      if (isDue(c, now)) dueCards.push(c);
      else extraCards.push(c);
    });

    const shortDue = (a, b) => (b.shortReviewAt || 0) - (a.shortReviewAt || 0);
    dueCards.sort((a, b) => {
      const as = a.shortReviewAt > 0 && a.shortReviewAt <= now ? 1 : 0;
      const bs = b.shortReviewAt > 0 && b.shortReviewAt <= now ? 1 : 0;
      if (as !== bs) return bs - as;
      if (as) return shortDue(a, b);
      return a.nextReview - b.nextReview;
    });
    // v2.8：最近加入的新词排在最前面
    freshNew.sort((a, b) => b.createdAt - a.createdAt);
    // v3.3：未到期卡排序 —— 先复习今天刚学的新词，再是其它未到复习日的卡
    extraCards.sort((a, b) => {
      const at = a.firstStudiedAt >= today ? 1 : 0;
      const bt = b.firstStudiedAt >= today ? 1 : 0;
      if (at !== bt) return bt - at;
      return a.nextReview - b.nextReview;
    });

    // 软上限：先按剩余额度放行，超额的新词留在 hasMore 里由用户决定是否继续
    const remaining = Math.max(0, limit - todayNewCount);
    const newCardsAllowed = limit > 0 ? freshNew.slice(0, remaining) : freshNew.slice();
    const newCardsRemain = limit > 0 ? freshNew.slice(remaining) : [];
    // v2.8：今日新词列表口径 = 今天已学的 + 今天待学的（学过也显示），统一按加入时间倒序
    const todayNewList = todayNewCards.concat(newCardsAllowed).sort((a, b) => b.createdAt - a.createdAt);

    return {
      dueCards,
      newCardsAllowed,
      newCardsRemain,
      extraCards,
      todayNewCards,
      todayNewList,
      // v2.8：开始学习 = 先新词后复习
      recommended: newCardsAllowed.concat(dueCards),
      todayNewCount,
      limit,
      hasMoreNew: newCardsRemain.length > 0,
      count: dueCards.length + newCardsAllowed.length,
      dueCount: dueCards.length
    };
  }

  return {
    DAY, SHORT_INTERVALS, LADDER_MS, LADDER_LABELS, stepOf, levelOf,
    isNew, isMastered, isDue, levelName, formatInterval, formatDate,
    computeNext, gradeCard, previewNext, buildQueue, todayStart
  };
})();
