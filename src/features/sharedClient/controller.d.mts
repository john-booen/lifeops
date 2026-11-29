import type { Component, ItemView, Plugin, WorkspaceLeaf } from "obsidian";
import type { ConfigStorage, SharedConfig } from "./config";
export class SharedClientController extends Component {
  constructor(owner: Plugin, storage: ConfigStorage, config: SharedConfig, viewType: string);
  ready: boolean; stopped: boolean; failure?: string;
  start(): Promise<void>;
  createView(leaf: WorkspaceLeaf): ItemView;
  syncMirror(): Promise<void>;
  open(): Promise<void>;
  onunload(): void;
}
