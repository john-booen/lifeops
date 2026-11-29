import {expect,it,vi} from 'vitest';
vi.mock('obsidian',()=>({
 Component:class{},
 // Native ItemView asks the subclass's type before the subclass constructor runs.
 ItemView:class{observedType:string;constructor(_leaf:unknown){this.observedType=(this as unknown as {getViewType():string}).getViewType();}},
 Modal:class{},TFile:class{},TFolder:class{},Notice:class{},requestUrl:vi.fn(()=>{throw Error('Unexpected request');})
}));
const {SharedClientController}=await import('../src/features/sharedClient/controller.mjs');
it('constructs the existing shared view when the native base class reads its type before plugin assignment',()=>{
 const owner={app:{},manifest:{id:'lifeops-assistant'}};
 for(const type of ['lifeops-assistant-view','fixture-view']){
  const controller=new SharedClientController(owner as never,{load:()=>null,save:async()=>{}},{format:1,client:'mac-a',origin:'http://127.0.0.1:1234'},type);
  const view=controller.createView({} as never);expect(view.getViewType()).toBe(type);expect((view as unknown as {observedType:string}).observedType).toBe(type);
 }
});
