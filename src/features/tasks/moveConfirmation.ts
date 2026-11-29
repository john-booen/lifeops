import {Modal,type App} from "obsidian";

/** Keep the complete frozen preview in Obsidian without blocking its native window. */
export class TaskMoveConfirmationModal extends Modal {
  private decided=false;
  constructor(app:App,private readonly preview:string,private readonly confirm:()=>void){super(app);}
  onOpen():void{
    this.contentEl.empty();this.contentEl.addClass("lifeops-form-modal");
    this.contentEl.createEl("h2",{text:"确认改期"});
    const text=this.contentEl.createDiv({cls:"lifeops-task-move-preview",text:this.preview});
    text.style.whiteSpace="pre-wrap";text.style.userSelect="text";text.style.maxHeight="60vh";text.style.overflowY="auto";
    const buttons=this.contentEl.createDiv({cls:"modal-button-container"});
    const cancel=buttons.createEl("button",{text:"取消"});cancel.type="button";cancel.onclick=()=>this.decide(false);
    const save=buttons.createEl("button",{text:"确认改期",cls:"mod-cta"});save.type="button";save.onclick=()=>this.decide(true);
    cancel.focus();
  }
  private decide(confirmed:boolean):void{
    if(this.decided)return;this.decided=true;this.close();if(confirmed)this.confirm();
  }
  onClose():void{this.decided=true;this.contentEl.empty();}
}
