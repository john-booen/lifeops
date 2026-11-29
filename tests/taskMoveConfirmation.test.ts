import {afterEach,beforeEach,expect,it,vi} from "vitest";
import type {App} from "obsidian";
import {buildTaskFromInput} from "../src/vaultApi";
import {recordRevision} from "../src/operationIdentity";
const observed=vi.hoisted(()=>({modals:[] as any[]}));
vi.mock("obsidian",()=>{
 class Element {
  children:Element[]=[];style:Record<string,string>={};text="";type="";events=new Map<string,(()=>void)[]>();onclick?:()=>void;
  constructor(readonly tag="div",props:any={}){this.text=props.text??"";}
  createEl(tag:string,props:any={}){const child=new Element(tag,props);this.children.push(child);return child;}
  createDiv(props:any={}){return this.createEl("div",props);}
  empty(){this.children=[];}
  addClass(..._names:string[]){}
  addEventListener(name:string,fn:()=>void){this.events.set(name,[...(this.events.get(name)??[]),fn]);}
  focus(){}
  click(){this.onclick?.();for(const fn of this.events.get("click")??[])fn();}
 }
 return{Modal:class {contentEl=new Element();constructor(readonly app:unknown){}open(){observed.modals.push(this);(this as any).onOpen();}close(){(this as any).onClose();}},Notice:class {}};
});
const {moveTasksTomorrow}=await import("../src/features/tasks/moveActions");
const find=(node:any,text:string):any=>node.tag==="button"&&node.text===text?node:node.children.map((child:any)=>find(child,text)).find(Boolean);
beforeEach(()=>{observed.modals=[];vi.useFakeTimers();vi.setSystemTime(new Date(2026,10,29,23,59));vi.stubGlobal("window",{confirm:()=>{throw Error("Blocking native confirmation must not be used");}});});
afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});
function fixture(){
 const task=buildTaskFromInput({title:"虚构周计划",date:"2026-11-27",endDate:"2026-12-03",scheduleMode:"window",dueDate:"2026-12-02",dueTime:"17:30"},new Date(),()=>"fictional-move-week"),save=vi.fn(async()=>{}),run=vi.fn(async(_text:string,action:()=>Promise<void>)=>{await action();}),host={app:{} as App,controller:{moveTasksToDate:save},run};return{task,host,save,run};
}
it.each(["cancel","close"])("keeps every task and write operation untouched when the complete preview is dismissed by %s",async how=>{
 const f=fixture(),before=structuredClone(f.task);moveTasksTomorrow(f.host,[f.task],true);expect(observed.modals).toHaveLength(1);expect(f.run).not.toHaveBeenCalled();expect(f.save).not.toHaveBeenCalled();const modal=observed.modals[0];if(how==="cancel")find(modal.contentEl,"取消").click();else modal.close();expect(f.run).not.toHaveBeenCalled();expect(f.save).not.toHaveBeenCalled();expect(f.task).toEqual(before);
});
it("confirms once with the exact identities, original versions and absolute date frozen before midnight",async()=>{
 const f=fixture(),revision=recordRevision(f.task);moveTasksTomorrow(f.host,[f.task],true);const modal=observed.modals[0],confirm=find(modal.contentEl,"确认改期");expect(confirm).toBeDefined();vi.setSystemTime(new Date(2026,10,30,0,1));f.task.note="虚构另一端在预览后修改";confirm.click();confirm.click();await Promise.resolve();expect(f.run).toHaveBeenCalledTimes(1);expect(f.save).toHaveBeenCalledExactlyOnceWith([f.task.id],"2026-11-30",{[f.task.id]:revision});
});
it("keeps a direct calendar move without a conflict immediate and uses the same original write entry",async()=>{
 const f=fixture();f.task.dueDate="2026-12-31";moveTasksTomorrow(f.host,[f.task],false);await Promise.resolve();expect(observed.modals).toHaveLength(0);expect(f.save).toHaveBeenCalledExactlyOnceWith([f.task.id],"2026-11-30",{[f.task.id]:recordRevision(f.task)});
});
