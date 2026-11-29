import { ItemView, Notice, type Plugin, type WorkspaceLeaf } from "obsidian";
import { validateSharedConfig, type SharedConfig, type SharedMode } from "./config";
import type { SharedClientController } from "./controller.mjs";

export interface SharedClientMount { close(): void }

/** Invoked only after the startup gate has disabled all local LifeOps processing. */
export async function mountSharedClient(owner: Plugin, mode: Exclude<SharedMode, {kind: "local"}>, viewType: string, current: () => boolean): Promise<SharedClientMount> {
  let controller: SharedClientController | undefined, starting = false, error = mode.error;
  const start = async (config: SharedConfig) => {
    if (starting || !current() || !mode.storage) return;
    starting = true;
    try {
      const { SharedClientController } = await import("./controller.mjs");
      if (!current()) return;
      controller = new SharedClientController(owner, mode.storage, config, viewType);
      owner.addChild(controller);
      await controller.start();
      if (!current()) controller.unload();
      else error = undefined;
    } catch { controller?.unload(); error = "共享连接未就绪；原稿保留，本机任务处理保持关闭"; }
    finally { starting = false; }
  };
  class SetupView extends ItemView {
    getViewType() { return viewType; }
    getDisplayText() { return "LifeOps"; }
    getIcon() { return "messages-square"; }
    async onOpen() {
      this.contentEl.empty();
      this.contentEl.createEl("h2", {text: "LifeOps 共享模式样机"});
      this.contentEl.createEl("p", {text: "此库只使用全虚构资料。聊天、任务、确认和撤销交给同一服务；本机模型、建库、索引及主动提醒保持关闭。"});
      if (error) this.contentEl.createEl("p", {text: error});
      if (!mode.client || !mode.storage) return;
      this.contentEl.createEl("p", {text: mode.client === "mac-a" ? "这是虚构 Mac A" : "这是虚构 Mac B"});
      const input = this.contentEl.createEl("input", {type: "text", placeholder: "本机或私网 HTTPS 虚构服务地址"});
      input.value = mode.config?.origin ?? "";
      input.style.width = "100%";
      const status = this.contentEl.createEl("p");
      const button = this.contentEl.createEl("button", {text: "连接虚构服务"});
      button.onclick = async () => {
        button.disabled = true;
        try {
          const config = validateSharedConfig({...mode.config, format: 1, client: mode.client, origin: input.value.trim(), ...(mode.requireHttps ? {requireHttps: true} : {}), ...(mode.instanceId ? {instanceId: mode.instanceId} : {})}, mode.client!);
          if (!current()) return;
          // Existing credentials belong to their original service, never a newly typed origin.
          if (mode.config?.origin !== config.origin) { delete config.deviceToken; delete config.previousConnection; }
          await mode.storage!.save(config);
          if (!current()) return;
          controller?.unload();
          await start(config);
          if (controller?.ready && current()) {
            const leaf = owner.app.workspace.getLeaf("tab");
            await leaf.setViewState({type: viewType, active: true});
            if (current()) { this.leaf.detach(); await owner.app.workspace.revealLeaf(leaf); }
          } else status.setText(error ?? "连接尚未就绪，本机处理保持关闭");
        } catch { status.setText("请核对虚构服务地址；原稿和待发保留"); }
        finally { button.disabled = false; }
      };
    }
  }
  owner.registerView(viewType, leaf => controller?.ready ? controller.createView(leaf) : new SetupView(leaf));
  const open = async () => {
    if (!current()) return;
    let leaf = owner.app.workspace.getLeavesOfType(viewType)[0];
    if (!leaf) { leaf = owner.app.workspace.getLeaf("tab"); await leaf.setViewState({type: viewType, active: true}); }
    if (current()) await owner.app.workspace.revealLeaf(leaf);
  };
  owner.addRibbonIcon("messages-square", "LifeOps", () => void open());
  owner.addCommand({id: "open-lifeops", name: "打开 LifeOps", callback: () => void open()});
  owner.addCommand({id: "shared-mode-status", name: "查看共享模式状态", callback: () => new Notice(controller?.ready ? "全虚构共享入口；本机模型和任务处理保持关闭" : error ?? "请打开 LifeOps，接入虚构服务")});
  if (mode.config && !mode.error) await start(mode.config);
  return { close: () => { controller?.unload(); } };
}
