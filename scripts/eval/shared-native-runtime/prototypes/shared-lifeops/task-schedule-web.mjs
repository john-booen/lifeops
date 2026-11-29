// src/date.ts
function todayString() {
  return formatDate(/* @__PURE__ */ new Date());
}
var relativeDays = {
  \u4ECA\u5929: 0,
  \u4ECA\u65E5: 0,
  \u4ECA\u665A: 0,
  \u4ECA\u65E9: 0,
  \u6628\u5929: -1,
  \u6628\u65E5: -1,
  \u6628\u665A: -1,
  \u6628\u591C: -1,
  \u6628\u65E9: -1,
  \u524D\u5929: -2,
  \u5927\u524D\u5929: -3,
  \u660E\u5929: 1,
  \u660E\u65E5: 1,
  \u660E\u65E9: 1,
  \u660E\u665A: 1,
  \u540E\u5929: 2,
  \u5927\u540E\u5929: 3
};
var toolRelativeDays = { today: 0, tomorrow: 1, yesterday: -1 };
var weekdays = "\u4E00\u4E8C\u4E09\u56DB\u4E94\u516D\u65E5";
var digits = "\u3007\u4E00\u4E8C\u4E09\u56DB\u4E94\u516D\u4E03\u516B\u4E5D";
var dayNumberPattern = "[0-9\uFF10-\uFF19\u4E00\u4E8C\u4E09\u56DB\u4E94\u516D\u4E03\u516B\u4E5D\u5341]{1,3}";
var weekPrefixPattern = "\u8FD9\u5468|\u672C\u5468|\u4E0B\u5468";
var weekNumberPattern = "[\u4E00\u4E8C\u4E09\u56DB\u4E94\u516D\u65E5\u59291-7\uFF11-\uFF17]";
var weekDay = new RegExp(`^(${weekPrefixPattern}|\u5468)(${weekNumberPattern})$`, "u");
var monthDay = new RegExp(`^(?:(${dayNumberPattern})\u6708)?(${dayNumberPattern})[\u65E5\u53F7]$`, "u");
var thisWeekend = ["\u5468\u672B", "\u672C\u5468\u672B", "\u8FD9\u5468\u672B", "\u8FD9\u4E2A\u5468\u672B"];
var nextWeekend = ["\u4E0B\u5468\u672B", "\u4E0B\u4E2A\u5468\u672B"];
var monthEnd = ["\u6708\u5E95", "\u672C\u6708\u5E95", "\u8FD9\u4E2A\u6708\u5E95"];
var journalDateToken = [
  String.raw`[0-9０-９]{4}[-－][0-9０-９]{2}[-－][0-9０-９]{2}`,
  `(?:${dayNumberPattern}\u6708)?${dayNumberPattern}[\u65E5\u53F7]`,
  `(?:${weekPrefixPattern}|\u5468)${weekNumberPattern}`,
  ...[...Object.keys(relativeDays), ...thisWeekend, ...nextWeekend, ...monthEnd].sort((a, b) => b.length - a.length)
].join("|");
function validLocalDay(text) {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && formatDate(parseLocalDate(text)) === text;
}
function dateNumber(text) {
  if (/^\d{1,2}$/.test(text)) return Number(text);
  if (text.length === 1 && text !== "\u5341") return digits.indexOf(text);
  const parts = /^([一二三四五六七八九]?)十([一二三四五六七八九]?)$/.exec(text);
  if (!parts) return NaN;
  const [, tens, ones] = parts;
  return (tens ? digits.indexOf(tens) : 1) * 10 + (ones ? digits.indexOf(ones) : 0);
}
function normalizeJournalDate(value, baseDate = todayString()) {
  const text = value.trim().normalize("NFKC");
  if (validLocalDay(text)) return text;
  if (!validLocalDay(baseDate)) return "";
  if (Object.hasOwn(relativeDays, text)) return addDays(baseDate, relativeDays[text]);
  if (Object.hasOwn(toolRelativeDays, text.toLowerCase())) return addDays(baseDate, toolRelativeDays[text.toLowerCase()]);
  const week = weekDay.exec(text);
  if (week) {
    const day2 = week[2] === "\u5929" ? 6 : /^\d$/.test(week[2]) ? Number(week[2]) - 1 : weekdays.indexOf(week[2]);
    return addDays(startOfWeek(baseDate), day2 + (week[1] === "\u4E0B\u5468" ? 7 : 0));
  }
  if (thisWeekend.includes(text)) {
    return parseLocalDate(baseDate).getDay() === 0 ? baseDate : addDays(startOfWeek(baseDate), 5);
  }
  if (nextWeekend.includes(text)) return addDays(startOfWeek(baseDate), 12);
  const [year, month] = baseDate.split("-");
  if (monthEnd.includes(text)) return formatDate(new Date(Number(year), Number(month), 0));
  const day = monthDay.exec(text);
  if (!day) return "";
  const withMonth = day[1] ? String(dateNumber(day[1])).padStart(2, "0") : month;
  const result = `${year}-${withMonth}-${String(dateNumber(day[2])).padStart(2, "0")}`;
  return validLocalDay(result) ? result : "";
}
function formatDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}
function startOfWeek(dateString) {
  const date = parseLocalDate(dateString);
  const day = date.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  date.setDate(date.getDate() + diff);
  return formatDate(date);
}
function parseLocalDate(dateString) {
  const [year, month, day] = dateString.split("-").map(Number);
  return new Date(year, month - 1, day);
}
function addDays(dateString, days) {
  const date = parseLocalDate(dateString);
  date.setDate(date.getDate() + days);
  return formatDate(date);
}

// src/taskSchedule.ts
function taskScheduleMode(task) {
  if (task.scheduleMode) return task.scheduleMode;
  if (!task.date || !task.endDate || task.endDate <= task.date) return "fixed";
  const start = timeMinutes(task.startTime), end = timeMinutes(task.endTime);
  return task.endDate === addDays(task.date, 1) && start !== void 0 && end !== void 0 && end <= start ? "fixed" : "window";
}
function timeMinutes(value) {
  if (!value || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return void 0;
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}
function validateTaskSchedule(task) {
  if (task.scheduleMode !== void 0 && task.scheduleMode !== "fixed" && task.scheduleMode !== "window") throw new Error("\u8BF7\u9009\u62E9\u6709\u6548\u7684\u4EFB\u52A1\u5B89\u6392\u65B9\u5F0F\u3002");
  if (task.estimateMin !== void 0 && (!Number.isFinite(task.estimateMin) || task.estimateMin <= 0)) {
    throw new Error("\u4F30\u8BA1\u65F6\u957F\u987B\u4E3A\u5927\u4E8E\u96F6\u7684\u5206\u949F\u6570\uFF0C\u4E5F\u53EF\u4EE5\u7559\u7A7A\u3002");
  }
  for (const value of [task.startTime, task.endTime]) {
    if (value !== void 0 && (typeof value !== "string" || value && timeMinutes(value) === void 0)) {
      throw new Error("\u8BA1\u5212\u65F6\u523B\u987B\u4E3A\u6709\u6548\u7684 HH:mm\uFF0C\u4E5F\u53EF\u4EE5\u6E05\u7A7A\u3002");
    }
  }
  if (!task.startTime && !task.endTime && !task.endDate && task.scheduleMode !== "window") return;
  if (normalizeJournalDate(task.date) !== task.date || !task.date || task.endDate && normalizeJournalDate(task.endDate) !== task.endDate) {
    throw new Error("\u8BF7\u5148\u9009\u62E9\u6709\u6548\u7684\u5B89\u6392\u65E5\u671F\uFF0C\u518D\u586B\u5199\u8BA1\u5212\u65F6\u523B\u3002");
  }
  const endDate = task.endDate || task.date;
  if (endDate < task.date) throw new Error("\u8BA1\u5212\u7ED3\u675F\u65E5\u671F\u4E0D\u80FD\u65E9\u4E8E\u5F00\u59CB\u65E5\u671F\u3002");
  if (task.startTime && task.endTime && endDate === task.date && task.endTime <= task.startTime) {
    throw new Error("\u8BA1\u5212\u7ED3\u675F\u987B\u665A\u4E8E\u5F00\u59CB\uFF1B\u8DE8\u5929\u5B89\u6392\u8BF7\u586B\u5199\u7ED3\u675F\u65E5\u671F\u3002");
  }
}
export {
  taskScheduleMode,
  validateTaskSchedule
};
