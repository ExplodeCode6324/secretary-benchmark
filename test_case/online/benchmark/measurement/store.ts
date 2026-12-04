import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { repository, deploymentGuard, noLinks } from '../io.ts';
export const digest = (x: string | Buffer) => createHash('sha256').update(x).digest('hex');
export const read = (p: string): any => JSON.parse(fs.readFileSync(p,'utf8'));
export function save(p: string, value: unknown) {
  fs.mkdirSync(path.dirname(p), {recursive:true, mode:0o700});
  fs.writeFileSync(p, JSON.stringify(value,null,2)+'\n', {flag:'wx',mode:0o600});
}
export function rootFor(id: string) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw Error('INVALID_MEASUREMENT_ID');
  const root=path.join(repository,'.local/benchmark',id); deploymentGuard(repository,root); return root;
}
export function source() {
  return {benchmark:execFileSync('git',['rev-parse','HEAD'],{cwd:repository,encoding:'utf8'}).trim(),
    sut:execFileSync('git',['rev-parse','HEAD'],{cwd:path.join(repository,'sut/secretary'),encoding:'utf8'}).trim()};
}
export function cleanSource() {
  if(execFileSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:repository,encoding:'utf8'}).trim()) throw Error('MEASUREMENT_REQUIRES_CLEAN_SOURCE');
  return source();
}
export function seal(root: string, names: string[], filename="sealed.json") {
  const hashes=Object.fromEntries(names.map(n=>[n,digest(fs.readFileSync(path.join(root,n)))]));
  save(path.join(root,filename),{schema:'measurement-seal-v1',hashes});
}
export function executionFile(root:string) {
  if(fs.existsSync(path.join(root,'sealed.json')))return path.join(root,'execution.json');
  const started=path.join(root,'started.json');
  if(fs.existsSync(started)){
    const pid=read(started).pid;
    if(!Number.isSafeInteger(pid)||pid<=0)throw Error('INVALID_RUNNER_PID');
    try{process.kill(pid,0);}catch(error:any){if(error.code==='ESRCH')return path.join(root,'partial-execution.json');throw error;}
    throw Error('RUN_IN_PROGRESS');
  }
  throw Error('RUN_NOT_STARTED');
}
export function verify(root: string) {
  noLinks(root);const execution=executionFile(root);
  const seal=read(path.join(root,fs.existsSync(path.join(root,'sealed.json'))?'sealed.json':'partial-sealed.json'));
  if(seal.schema!=='measurement-seal-v1') throw Error('INVALID_SEAL');
  for(const [name,hash] of Object.entries(seal.hashes)) {
    if(path.isAbsolute(name)||name.split('/').includes('..'))throw Error('INVALID_MEMBER');
    noLinks(path.join(root,name));
    if(digest(fs.readFileSync(path.join(root,name)))!==hash) throw Error('SEALED_BYTES_CHANGED: '+name);
  }
  return read(execution);
}
export function createRun() {const id=randomUUID(),root=rootFor(id);fs.mkdirSync(path.dirname(root),{recursive:true,mode:0o700});fs.mkdirSync(root,{mode:0o700});return {id,root};}
export class ProgressClock {
  private last: number; private signature=''; private waiting=false;
  constructor(readonly limitMs=900_000, readonly now=()=>Date.now()) {this.last=now();}
  observe(signature: string, waiting=false) {
    if(signature!==this.signature || this.waiting || waiting)this.last=this.now();
    this.signature=signature;this.waiting=waiting;
  }
  check() {if(!this.waiting && this.now()-this.last>=this.limitMs)throw Error('STALLED');}
}
export async function attempts<T>(perform:(attempt:number)=>Promise<T>, failed:(attempt:number,error:unknown)=>void) {
  for(let attempt=1;attempt<=3;attempt++)try{return await perform(attempt);}catch(error){failed(attempt,error);if(attempt===3)throw error;}
  throw Error('UNREACHABLE');
}

export function evidenceFiles(root:string, relative=''):string[] {
  return fs.readdirSync(path.join(root,relative)).flatMap(name=>{
    if(['pg','target','grades','database-private.json','sealed.json','partial-sealed.json','stop-request.json'].includes(name))return [];
    const member=path.join(relative,name),file=path.join(root,member),st=fs.lstatSync(file);
    if(st.isSymbolicLink())throw Error('SYMLINK_EVIDENCE');
    return st.isDirectory()?evidenceFiles(root,member):[member];
  }).sort();
}
