// src/features/tasks/confirmationText.ts
function isLiteralTaskConfirmation(text) {
  const answer = text.trim().replace(/[。！？.!?]+$/u, "").trim();
  return ["\u786E\u8BA4", "\u786E\u5B9A", "\u662F"].includes(answer);
}
function isLiteralTaskCancellation(text) {
  return /^(?:取消|算了|不用了|先不保存)[。！？.!?]*$/u.test(text.trim());
}
export {
  isLiteralTaskCancellation,
  isLiteralTaskConfirmation
};
