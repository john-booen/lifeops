import {after} from 'node:test';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {historicalSharedFixture} from './historical-shared.mjs';

/** Retain old migration evidence without shipping old readers in the product. */
export async function localFormatHistory(){
  const history=await historicalSharedFixture('71ac7bb2109d3099bad344bdcdc40bb8604a6cad',{loadService:false});
  after(()=>history.close());
  const load=name=>import(pathToFileURL(join(history.folder,'prototypes/shared-lifeops',name)).href);
  return {clientBackup:await load('client-backup.mjs'),fileBackup:await load('file-backup.mjs'),fileClient:await load('file-client.mjs'),turnStorage:await load('core-runtime/turn-storage.mjs'),turnMailbox:await load('core-runtime/turn-mailbox.mjs'),sourceReference:await load('source-reference.mjs')};
}
