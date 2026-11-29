import { Notice,type App } from "obsidian";
import type { LifeOpsTask } from "../../types";
import { tomorrowTaskMove } from "./movePreview";
import {TaskMoveConfirmationModal} from "./moveConfirmation";

interface MoveHost {
  app:App;
  controller: {moveTasksToDate(taskIds: string[], date: string, expectedRevisions?: Record<string, string>): Promise<void>};
  run(success: string, action: () => Promise<void>): Promise<void>;
}
export function moveTasksTomorrow(host: MoveHost, tasks: LifeOpsTask[], alwaysConfirm: boolean): void {
  let preview: ReturnType<typeof tomorrowTaskMove>;
  try { preview = tomorrowTaskMove(tasks); }
  catch (error) { new Notice(error instanceof Error ? error.message : "无法准备改期，请刷新后再试。"); return; }
  const save=()=>{void host.run(`任务已安排到 ${preview.date}，原必须截止保留`,()=>host.controller.moveTasksToDate(preview.taskIds,preview.date,preview.expectedRevisions));};
  if(alwaysConfirm||preview.conflicts.length)new TaskMoveConfirmationModal(host.app,preview.confirmationText,save).open();
  else save();
}
