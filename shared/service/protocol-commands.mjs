import {CommandError,commandCheck as check,commandText as text,commandMessage as message} from './command-error.mjs';
import {applyNoteCommand,applyNoteLifecycle,NoteError} from './notes.mjs';
import {DEFAULT_MORNING_POLICY,normalizeMorningPolicy} from './morning.mjs';
import {SourceReferenceError,applyNoteReference} from './source-reference.mjs';
const kinds=new Set(['configureMorning','putNote','renameNote','deleteNote','restoreNote','capture','setNoteReference']);
export const isSharedProtocolCommand=command=>kinds.has(command.type);
/** Protocol records only. Tasks and model dialogue require the canonical core. */
export function applySharedProtocolCommand(state,c){
 const at=new Date().toISOString();switch(c.type){
    case 'configureMorning':{
      const before=state.morningPolicy??DEFAULT_MORNING_POLICY;check(c.expectedVersion===before.version,'晨报设置已在另一端更新，请核对当前设置',409);let policy;try{policy=normalizeMorningPolicy(c,before.version+1);}catch(error){throw new CommandError(error.message);}
      state.morningProtocolVersion=1;state.morningPolicy=policy;state.morningBriefings??=[];return {status:'saved',morningPolicyVersion:policy.version};
    }
    case 'putNote':case 'renameNote':case 'deleteNote':case 'restoreNote':{
      try{return c.type==='putNote'?applyNoteCommand(state,c):applyNoteLifecycle(state,c);}catch(error){if(error instanceof NoteError)throw new CommandError(error.message,error.status);throw error;}
    }
    case 'capture':{
      const content=text(c.content),id='capture-'+c.id,thread='conversation-'+c.id;
      state.captures.push({id,content,client:c.client,at,conversationId:thread});
      state.conversations.push({id:thread,title:content.slice(0,40),messages:[message('user',content,c)]});
      return {captureId:id,conversationId:thread,status:'saved'};
    }
    case 'setNoteReference':{try{return applyNoteReference(state,c,at);}catch(error){if(error instanceof SourceReferenceError)throw new CommandError(error.message,error.status);throw error;}}
 default:throw new CommandError('此协议入口不执行任务或模型对话');
 }
}
