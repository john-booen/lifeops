import {randomUUID} from 'node:crypto';
export class CommandError extends Error {
  constructor(message,status=400){super(message);this.status=status;}
}
export function commandCheck(condition,message,status){if(!condition)throw new CommandError(message,status);}
export function commandText(value,max=16000){commandCheck(typeof value==='string'&&!!value.trim()&&value.length<=max,'文字为空或过长');return value.trim();}
export const commandMessage=(role,content,command)=>({id:randomUUID(),commandId:command.id,role,content,client:command.client,at:new Date().toISOString()});
