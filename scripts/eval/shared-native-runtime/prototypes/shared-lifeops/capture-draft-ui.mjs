import{readCaptureDraftState,saveCaptureDraft,selectCaptureDraft}from'./capture-drafts.mjs';

export async function createCaptureDraftUI({db,input,status,host,summary,isPaused=()=>false,onError=()=>{},onRecovered=()=>{}}){
  let active=null,generation=0,pending,running=null,lastError=null,total=0;
  const rows=new Map(),cards=new Map();
  const say=text=>{if(status.textContent!==text)status.textContent=text;};
  const node=(tag,text)=>{const element=document.createElement(tag);if(text!==undefined)element.textContent=text;return element;};
  const render=()=>{
    const label='本机灵感草稿 · '+total+'条';if(summary.textContent!==label)summary.textContent=label;
    for(const[id,card]of cards)if(!rows.has(id)){card.element.remove();cards.delete(id);}
    for(const row of rows.values()){
      let card=cards.get(row.id);
      if(!card){
        const element=node('article'),preview=node('p'),state=node('small'),button=node('button','继续编辑');element.className='card';element.dataset.captureDraftId=row.id;button.type='button';
        button.onclick=async()=>{button.disabled=true;try{
          if(isPaused())throw Error('本机正在核对或备份，当前输入保留');await settle();if(isPaused())throw Error('本机正在核对或备份，当前输入保留');
          const epoch=generation,selected=await selectCaptureDraft(db,row.id);
          if(epoch!==generation||isPaused())throw Error('当前输入已继续，先保留本机新稿');
          active=selected;generation++;input.value=selected.content;lastError=null;rows.set(selected.id,selected);render();say('已打开本机草稿，尚未提交共享。');input.focus();
        }catch(error){onError(error.message);}finally{button.disabled=false;}};
        element.append(preview,state,button);host.append(element);card={element,preview,state,button,version:null,active:null};cards.set(row.id,card);
      }
      if(card.version!==row.version){card.preview.textContent=row.content.slice(0,160)+(row.content.length>160?'…':'');card.version=row.version;}
      const editing=row.id===active?.id;if(card.active!==editing){card.state.textContent=editing?'正在编辑 · 尚未提交共享':'保存在这台设备 · 尚未提交共享';card.button.textContent=editing?'正在编辑':'继续编辑';card.active=editing;}
    }
  };
  async function drain(){
    while(pending!==undefined){
      const content=pending;pending=undefined;say('正在保存本机草稿…');
      try{
        const saved=await saveCaptureDraft(db,{active,content,updatedAt:new Date().toISOString(),newId:'capture-'+crypto.randomUUID()});
        if(saved.observed)rows.set(saved.observed.id,saved.observed);if(saved.removed)rows.delete(saved.removed);if(saved.active)rows.set(saved.active.id,saved.active);
        const priorError=lastError;active=saved.active;total=saved.totalCount;lastError=null;render();
        say(saved.forked?'另一窗口有新稿，已另外保留这次原话，尚未提交共享。':content?'已存本机草稿，尚未提交共享。':'输入已清空，本机当前草稿已移除。');
        if(priorError)try{onRecovered(priorError.message);}catch{}
      }catch(error){lastError=error;pending=undefined;say('本机草稿未保存，输入仍在；请暂时保留页面。');onError(error.message);}
    }
  }
  function schedule(content){
    pending=content;
    if(!running)running=drain().finally(()=>{running=null;if(pending!==undefined)schedule(pending);});
    return running;
  }
  async function settle(){while(running)await running;if(lastError)throw lastError;}
  async function refresh({restoreInput=true}={}){
    await settle();const state=await readCaptureDraftState(db);rows.clear();for(const row of state.drafts)rows.set(row.id,row);total=state.drafts.length;
    if(restoreInput&&!input.value&&!active&&state.active){active=state.active;input.value=active.content;generation++;say('已恢复本机草稿，尚未提交共享。');}
    render();
  }
  const loaded=await readCaptureDraftState(db);for(const row of loaded.drafts)rows.set(row.id,row);total=loaded.drafts.length;active=loaded.active;
  if(active){input.value=active.content;say('已恢复本机草稿，尚未提交共享。');}else say('输入会先保存到本机草稿；点“存下灵感”后才提交共享。');render();
  input.addEventListener('input',()=>{generation++;if(isPaused()){say('本机正在核对，输入尚未保存，请暂时保留页面。');return;}schedule(input.value);});
  host.closest('details')?.addEventListener('toggle',()=>{if(host.closest('details').open)void refresh({restoreInput:false}).catch(error=>onError(error.message));});
  return{
    settle,refresh,
    async prepareSubmission(){
      if(isPaused())throw Error('本机正在核对，输入保留');const content=input.value,epoch=generation;if(!content.trim())return null;
      schedule(content);await settle();return{id:active?.id??null,version:active?.content===content?active.version:null,content,generation:epoch};
    },
    async afterSubmission(snapshot){
      if(generation===snapshot.generation&&input.value===snapshot.content){input.value='';active=null;generation++;say('原话已存入待发，按实际回执显示同步结果。');}
      await refresh({restoreInput:false});
    }
  };
}
