const { db } = require('./db');

/**
 * level_rules 테이블을 기반으로 누적 경험치에 해당하는 레벨과 진행 상태를 계산한다.
 */
function getLevelRules() {
  return db.prepare('SELECT level, required_exp FROM level_rules ORDER BY level ASC').all();
}

function calculateLevelProgress(totalExp) {
  const safeExp = Math.max(0, Number(totalExp) || 0);
  const rules = getLevelRules();

  if (rules.length === 0) {
    return {
      level: 1,
      exp: safeExp,
      currentLevelExp: 0,
      nextLevelExp: 100,
      progressExp: safeExp,
      neededForNext: 100,
      remainingToNext: Math.max(0, 100 - safeExp),
      progressPercent: Math.min(100, Math.round((safeExp / 100) * 100)),
      isMaxLevel: false,
    };
  }

  let currentRule = rules[0];
  let nextRule = rules[1] || null;

  for (let i = 0; i < rules.length; i++) {
    if (safeExp >= rules[i].required_exp) {
      currentRule = rules[i];
      nextRule = rules[i + 1] || null;
    } else {
      break;
    }
  }

  if (!nextRule) {
    return {
      level: currentRule.level,
      exp: safeExp,
      currentLevelExp: currentRule.required_exp,
      nextLevelExp: null,
      progressExp: safeExp - currentRule.required_exp,
      neededForNext: 0,
      remainingToNext: 0,
      progressPercent: 100,
      isMaxLevel: true,
    };
  }

  const span = Math.max(1, nextRule.required_exp - currentRule.required_exp);
  const progressExp = safeExp - currentRule.required_exp;
  const remainingToNext = Math.max(0, nextRule.required_exp - safeExp);
  const progressPercent = Math.min(100, Math.max(0, Math.round((progressExp / span) * 100)));

  return {
    level: currentRule.level,
    exp: safeExp,
    currentLevelExp: currentRule.required_exp,
    nextLevelExp: nextRule.required_exp,
    progressExp,
    neededForNext: span,
    remainingToNext,
    progressPercent,
    isMaxLevel: false,
  };
}

function getTodayDateString() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

module.exports = {
  getLevelRules,
  calculateLevelProgress,
  getTodayDateString,
};
