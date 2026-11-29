// src/features/tasks/confirmationText.ts
function isLiteralTaskConfirmation(text) {
  const answer = text.trim().replace(/[。！？.!?]+$/u, "").trim();
  return ["\u786E\u8BA4", "\u786E\u5B9A", "\u662F"].includes(answer);
}
export {
  isLiteralTaskConfirmation
};
