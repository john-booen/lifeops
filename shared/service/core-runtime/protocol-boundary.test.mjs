import {test} from 'node:test';import assert from 'node:assert/strict';
import {applySharedProtocolCommand} from '../protocol-commands.mjs';
import {CommandError} from '../command-error.mjs';
test('shared protocol storage refuses every task or model action without modifying the supplied facts',()=>{
 const state={captures:[],conversations:[],tasks:[{id:'fictional-old',version:2}],confirmations:[],operations:{},revision:5},before=JSON.stringify(state);
 for(const type of ['createTask','proposeTaskEdit','setTaskCompletion','confirm','chat','startChat']){assert.throws(()=>applySharedProtocolCommand(state,{type,id:'fictional-request',client:'phone'}),error=>error instanceof CommandError&&error.status===400);assert.equal(JSON.stringify(state),before);}
});
