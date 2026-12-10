import fs from 'node:fs';
import path from 'node:path';
import {createRun,save,read,digest} from '../store.ts';
import {noLinks} from '../../io.ts';
import type {Plan,Execution} from './contract.ts';
export {save,read,digest};
export function prepareV2(plan:Plan){const {id,root}=createRun();save(path.join(root,'plan-v2.json'),plan);save(path.join(root,'prepared-v2.json'),{schema:'measurement-prepared-v2',id,planHash:digest(JSON.stringify(plan))});return {id,root};}
export function loadPlan(root:string):Plan{const p=read(path.join(root,'plan-v2.json'));const m=read(path.join(root,'prepared-v2.json'));if(p.schema!=='measurement-v2'||m.schema!=='measurement-prepared-v2'||digest(JSON.stringify(p))!==m.planHash)throw Error('PREPARED_V2_CHANGED');return p;}
export function sealV2(root:string,names:string[],filename='sealed-v2.json'){
  const hashes:Record<string,string>={};for(const name of [...new Set(names)].sort()){
    if(path.isAbsolute(name)||name.split(/[\\/]/).includes('..'))throw Error('INVALID_SEAL_MEMBER');
    const p=path.join(root,name);noLinks(p);hashes[name]=digest(fs.readFileSync(p));
  }save(path.join(root,filename),{schema:'measurement-seal-v2',hashes});
}
export function verifyV2(root:string):Execution{
  noLinks(root);const seal=read(path.join(root,'sealed-v2.json'));if(seal.schema!=='measurement-seal-v2')throw Error('INVALID_V2_SEAL');
  for(const [name,hash] of Object.entries(seal.hashes)){
    if(path.isAbsolute(name)||name.split(/[\\/]/).includes('..'))throw Error('INVALID_SEAL_MEMBER');
    if(digest(fs.readFileSync(path.join(root,name)))!==hash)throw Error('SEALED_V2_BYTES_CHANGED:'+name);
  }
  for(const name of ['plan-v2.json','execution-v2.json'])if(!seal.hashes[name])throw Error('INCOMPLETE_V2_SEAL');
  const execution=read(path.join(root,'execution-v2.json')) as Execution;
  if(execution.schema!=='measurement-execution-v2'||execution.planHash!==digest(JSON.stringify(read(path.join(root,'plan-v2.json')))))throw Error('EXECUTION_PLAN_MISMATCH');
  return execution;
}
export function exportV2(root:string,destination:string){verifyV2(root);fs.mkdirSync(destination,{mode:0o700});const seal=read(path.join(root,'sealed-v2.json'));for(const name of [...Object.keys(seal.hashes),'sealed-v2.json']){const to=path.join(destination,name);fs.mkdirSync(path.dirname(to),{recursive:true,mode:0o700});fs.copyFileSync(path.join(root,name),to,fs.constants.COPYFILE_EXCL);fs.chmodSync(to,0o600);}return destination;}
