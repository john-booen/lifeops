import {validSourceDate} from './source-reference-view.mjs';
export function taskMovePayload(selected,targetDate,state){
 if(state.executionEngine?.taskMoveFormApiVersion!==1)throw Error('当前服务尚未支持整批改期');
 if(!validSourceDate(targetDate))throw Error('请选择完整有效的目标日期');
 if(!selected.length||selected.length>20)throw Error('请一次选择一至二十项任务，所有选中项会一起预览');
 if(new Set(selected.map(t=>t.taskId)).size!==selected.length)throw Error('选中了重复任务，请重新选择');
 for(const target of selected){const row=state.tasks.find(t=>t.id===target.taskId);if(!row||row.title!==target.taskTitle||row.version!==target.expectedVersion||row.status!=='active')throw Error('有任务已在另一端更新，请重新选择后预览；本次没有改期');}
 return{targetDate,targets:structuredClone(selected)};
}
export function createTaskMoveUI({document,getState,enqueue,taskPlanText}){
 const $=id=>document.getElementById(id),selected=new Map();let signature;
 function render(state){
  $('task-move-panel').hidden=state.executionEngine?.taskMoveFormApiVersion!==1;
  const next=JSON.stringify(state.tasks);if(next===signature)return;signature=next;$('task-move-targets').replaceChildren();
  for(const task of state.tasks.filter(t=>t.status==='active')){
   const label=document.createElement('label'),box=document.createElement('input'),text=document.createElement('span');box.type='checkbox';box.checked=selected.has(task.id);text.textContent=task.title+' · '+taskPlanText(task);label.append(box,text);$('task-move-targets').append(label);
   box.onchange=()=>{if(box.checked){if(selected.size===20){box.checked=false;$('task-move-error').textContent='一次最多二十项；当前已选任务保留。';return;}selected.set(task.id,{taskId:task.id,taskTitle:task.title,expectedVersion:task.version});}else selected.delete(task.id);$('task-move-count').textContent='已选 '+selected.size+' 项';};
  }
  $('task-move-count').textContent='已选 '+selected.size+' 项';
 }
 $('task-move-clear').onclick=()=>{selected.clear();signature=undefined;$('task-move-error').textContent='';render(getState());};
 $('task-move-form').onsubmit=async event=>{
  event.preventDefault();const button=$('task-move-submit');button.disabled=true;
  try{const payload=taskMovePayload([...selected.values()],$('task-move-date').value,getState());await enqueue('proposeTaskMove',payload);selected.clear();signature=undefined;$('task-move-error').textContent='';render(getState());}
  catch(error){$('task-move-error').textContent=error.message;}
  finally{button.disabled=false;}
 };
 return{render};
}
