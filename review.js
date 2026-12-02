/* 拾词 · 复习算法：简化 SM-2 + 短间隔再学习 + Lv1~Lv5 掌握度 */
window.ShiciReview = (function () {
  'use strict';

  const DAY = 24 * 60 * 60 * 1000;
  // 「忘记」后的当天短间隔队列：1 分钟 → 10 分钟 → 1 小时
  const SHORT_INTERVALS = [1 * 60 * 1000, 10 * 60 * 1000, 60 * 60 * 1000];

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
      // 距上次短间隔太久则从头开始，否则升级到下一档
      if (!next.shortReviewAt || (now - next.shortReviewAt) > 2 * 60 * 60 * 1000) {
        next.shortStep = 0;
      } else {
        next.shortStep = Math.min(next.shortStep + 1, SHORT_INTERVALS.length - 1);
      }
      const delay = SHORT_INTERVALS[next.shortStep];
      next.shortReviewAt = now + delay;
      next.nextReview = next.shortReviewAt;
      next.interval = 0;
      return { card: next, delayMs: delay };
    }

    next.shortReviewAt = 0;
    next.shortStep = 0;

    if (grade === 'good') {
      next.repetitions += 1;
      if (next.repetitions === 1) next.interval = 1;
      else if (next.repetitions === 2) next.interval = 6;
      else next.interval = Math.min(365, Math.round(next.interval * next.ease));
      next.level = Math.min(5, next.repetitions);
    } else if (grade === 'easy') {
      next.ease = Math.min(3.0, round2(next.ease + 0.15));
      next.repetitions += 2;
      // 「简单」必须严格长于「一般」：先算出同样本卡走 good 的间隔作为下限
      const prevReps = next.repetitions - 2;
      let goodDays;
      if (prevReps === 0) goodDays = 1;
      else if (prevReps === 1) goodDays = 6;
      else goodDays = Math.min(365, Math.round(next.interval * next.ease));
      const grown = Math.max(goodDays + 1, Math.round(next.interval * next.ease * 1.3));
      next.interval = Math.min(365, grown);
      next.level = Math.min(5, next.repetitions);
    } else {
      return { card: next, delayMs: 0 };
    }

    const delay = next.interval * DAY;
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
   * 优先级：短间隔到期 > 普通到期 > 新词 > 未到期的未掌握卡（仅「继续学习」时用）
   */
  function buildQueue(cards, settings) {
    const now = Date.now();
    const today = todayStart();
    const limit = Number(settings && settings.dailyLimit) || 0;
    const todayNewCount = cards.filter((c) => c.firstStudiedAt && c.firstStudiedAt >= today).length;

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
    freshNew.sort((a, b) => a.createdAt - b.createdAt);
    extraCards.sort((a, b) => a.nextReview - b.nextReview);

    // 软上限：先按剩余额度放行，超额的新词留在 hasMore 里由用户决定是否继续
    const remaining = Math.max(0, limit - todayNewCount);
    const newCardsAllowed = limit > 0 ? freshNew.slice(0, remaining) : freshNew.slice();
    const newCardsRemain = limit > 0 ? freshNew.slice(remaining) : [];

    return {
      dueCards,
      newCardsAllowed,
      newCardsRemain,
      extraCards,
      recommended: dueCards.concat(newCardsAllowed),
      todayNewCount,
      limit,
      hasMoreNew: newCardsRemain.length > 0,
      count: dueCards.length + newCardsAllowed.length
    };
  }

  return {
    DAY, SHORT_INTERVALS,
    isNew, isMastered, isDue, levelName, formatInterval, formatDate,
    computeNext, gradeCard, previewNext, buildQueue, todayStart
  };
})();
