import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {randomUUID} from 'node:crypto';
import {noLinks} from '../../io.ts';
import {rootFor,save,read,digest,source,cleanSource} from '../store.ts';
import {compile} from './config.ts';
import {prepareV2,loadPlan,verifyV2,exportV2} from './store.ts';
import {executeV2,resumeV2} from './runner.ts';
import {gradeV2,readGradeV2,type Judge} from './scoring.ts';
import {reportV2} from './report.ts';
import {nativeJudge,pinnedJudgeRevision} from './judge.ts';
import type {Config,Plan,ModelRoute,Execution} from './contract.ts';
export type OperatorConfig={schema:'measurement-operator-v2';mode:'native'|'fixture';validation?:'scripted-native';measurement:Config;credentials?:{work?:{file:string;variable:string};judge?:{file:string;variable:string}};reader?:{hermes:string;python?:string};runtime?:{piRuntime?:string;prokConfig?:string};fixtureFailureArm?:string};
function requireValue(ok:unknown,reason:string):asserts ok{if(!ok)throw Error(reason);}
function resolveConfig(file:string):OperatorConfig{
 const filename=path.resolve(file),c=read(filename) as OperatorConfig;
 requireValue(c.schema==='measurement-operator-v2'&&['native','fixture'].includes(c.mode),'INVALID_OPERATOR_CONFIG');
 requireValue(Object.keys(c).every(k=>['schema','mode','validation','measurement','credentials','reader','runtime','fixtureFailureArm'].includes(k)),'UNKNOWN_OPERATOR_CONFIG_FIELD');
 requireValue(Object.keys(c.measurement??{}).every(k=>['schema','phase','b2','c2','c3','work','judge','oracleCanaries','arms','runIds'].includes(k)),'UNKNOWN_MEASUREMENT_FIELD');
 for(const route of [c.measurement?.work,c.measurement?.judge])requireValue(route&&Object.keys(route).every(k=>['provider','model','endpoint'].includes(k)),'MODEL_ROUTE_MUST_NOT_CONTAIN_CREDENTIAL');
 for(const ref of Object.values(c.credentials??{}))requireValue(Object.keys(ref).every(k=>['file','variable'].includes(k)),'CREDENTIAL_REFERENCE_ONLY');
 const resolve=(p:string)=>path.resolve(path.dirname(filename),p);
 for(const k of ['b2','c2','c3'] as const)c.measurement[k]=resolve(c.measurement[k]);
 for(const ref of Object.values(c.credentials??{})){ref.file=resolve(ref.file);requireValue(/^[A-Z_][A-Z_0-9]*$/.test(ref.variable),'INVALID_CREDENTIAL_VARIABLE');}
 if(c.reader){c.reader.hermes=resolve(c.reader.hermes);if(c.reader.python)c.reader.python=resolve(c.reader.python);}
 if(c.runtime?.piRuntime)c.runtime.piRuntime=resolve(c.runtime.piRuntime);
 if(c.runtime?.prokConfig)c.runtime.prokConfig=resolve(c.runtime.prokConfig);
 if(c.mode==='fixture')for(const route of [c.measurement.work,c.measurement.judge])requireValue(route.provider==='fixture'&&route.model==='scripted','FIXTURE_ROUTE_REQUIRED');
 else {requireValue(c.reader?.hermes,'NATIVE_READER_REQUIRED');requireValue(!c.fixtureFailureArm,'FIXTURE_OPTION_IN_NATIVE_CONFIG');if(c.validation){requireValue(c.validation==='scripted-native','INVALID_VALIDATION_MODE');for(const route of [c.measurement.work,c.measurement.judge])requireValue(['127.0.0.1','localhost','[::1]'].includes(new URL(route.endpoint).hostname),'SCRIPTED_NATIVE_REQUIRES_LOOPBACK');}}
 return c;
}
function credential(ref:{file:string;variable:string}|undefined,route:ModelRoute){
 if(!ref){const url=new URL(route.endpoint);requireValue(['127.0.0.1','localhost','[::1]'].includes(url.hostname),'PROTECTED_CREDENTIAL_REFERENCE_REQUIRED');return 'local-script-only';}
 noLinks(ref.file);const st=fs.statSync(ref.file);requireValue(st.isFile()&&st.uid===process.getuid?.()&&!(st.mode&0o077),'CREDENTIAL_MUST_BE_OWNER_ONLY');
 const entries=fs.readFileSync(ref.file,'utf8').split(/\r?\n/).map(l=>l.trim().replace(/^export\s+/,'' )).filter(l=>l.startsWith(ref.variable+'='));requireValue(entries.length===1,'CREDENTIAL_REFERENCE_MISSING_OR_AMBIGUOUS');
 const key=entries[0].slice(ref.variable.length+1).trim().replace(/^(["'])(.*)\1$/,'$2');requireValue(key&&!/\s/.test(key),'INVALID_CREDENTIAL');return key;
}
function implementation(){const dir=path.dirname(fileURLToPath(import.meta.url));return Object.fromEntries(fs.readdirSync(dir).filter(n=>/\.(ts|py|mjs)$/.test(n)).sort().map(n=>[n,digest(fs.readFileSync(path.join(dir,n)))]));}
function prepared(root:string){const c=read(path.join(root,'operator-v2.json')) as OperatorConfig,f=read(path.join(root,'candidate-v2.json'));requireValue(digest(JSON.stringify(c))===f.operatorHash,'OPERATOR_CONFIG_CHANGED');return {c,f};}
export function prepareOperator(file:string){
 const c=resolveConfig(file),plan=compile(c.measurement);
 if(c.mode==='native'&&!c.validation){const m=read(path.join(c.measurement.c3,'manifest.json'));for(const [actual,expected] of [[plan.work,m.systems?.work_model_group],[plan.judge,m.systems?.judge]])for(const k of ['provider','model','endpoint'])requireValue(expected&&actual[k as keyof ModelRoute]===expected[k],'C3_MODEL_ROUTE_MISMATCH:'+k);}
 const sources=c.mode==='native'?cleanSource():source();
 const prepared=prepareV2(plan);save(path.join(prepared.root,'operator-v2.json'),c);save(path.join(prepared.root,'candidate-v2.json'),{schema:'measurement-candidate-v2',mode:c.mode,validation:c.validation??null,phase:plan.phase,sources,runnerHashes:implementation(),operatorHash:digest(JSON.stringify(c)),planHash:digest(JSON.stringify(plan)),configHashes:plan.hashes,judgeRevision:c.mode==='native'?pinnedJudgeRevision:'scripted-fixture-v1',capacityWitness:'recorded per actual target in execution; not inferred from config'});
 return {...prepared,mode:c.mode,validation:c.validation??null,phase:plan.phase,denominators:plan.denominators};
}
async function judgeFor(c:OperatorConfig,plan:Plan):Promise<Judge>{if(c.mode==='fixture')return (await import('./operator-fixture.ts')).fixtureJudge(plan.judge);return nativeJudge(plan.judge,{key:credential(c.credentials?.judge,plan.judge),hermes:c.reader!.hermes,python:c.reader?.python});}
function verifyCandidate(root:string){const {c,f}=prepared(root);requireValue(JSON.stringify(implementation())===JSON.stringify(f.runnerHashes),'RUNNER_CHANGED_SINCE_PREPARE');requireValue(JSON.stringify(c.mode==='native'?cleanSource():source())===JSON.stringify(f.sources),'SOURCE_CHANGED_SINCE_PREPARE');return c;}
async function factoriesFor(c:OperatorConfig,plan:Plan){return c.mode==='fixture'?(await import('./operator-fixture.ts')).fixtureFactories(c.fixtureFailureArm):(await import('./adapters.ts')).createV2TargetFactories({apiKey:credential(c.credentials?.work,plan.work),pi:{runtimeDir:c.runtime?.piRuntime},prokbot:{configPath:c.runtime?.prokConfig}});}
function recordObserved(root:string,c:OperatorConfig,execution:Execution){save(path.join(root,'observed-candidate-v2.json'),{schema:'measurement-observed-candidate-v2',mode:c.mode,validation:c.validation??null,executionHash:digest(JSON.stringify(execution)),capacityWitnesses:execution.runs.map(r=>({run:r.run.id,arm:r.run.arm,capacity:r.final?.capacity??r.initial?.capacity??null,limitations:r.final?.limitations??r.initial?.limitations??[],failure:r.failure??null})),judgeRevision:prepared(root).f.judgeRevision});save(path.join(root,'operator-artifacts-v2.json'),{hashes:Object.fromEntries(['operator-v2.json','candidate-v2.json','observed-candidate-v2.json'].map(n=>[n,digest(fs.readFileSync(path.join(root,n)))]))});}
async function run(root:string){const c=verifyCandidate(root);const plan=loadPlan(root);const factories=await factoriesFor(c,plan);const execution=await executeV2(root,factories);recordObserved(root,c,execution);return {mode:c.mode,status:execution.status,denominators:execution.denominators};}
async function resume(root:string){const c=verifyCandidate(root);const plan=loadPlan(root);const factories=await factoriesFor(c,plan);const execution=await resumeV2(root,factories);recordObserved(root,c,execution);return {mode:c.mode,status:execution.status,denominators:execution.denominators,resumed:true};}
function verifyOperatorArtifacts(root:string){const receipt=read(path.join(root,'operator-artifacts-v2.json'));for(const n of ['operator-v2.json','candidate-v2.json','observed-candidate-v2.json'])requireValue(receipt.hashes[n]===digest(fs.readFileSync(path.join(root,n))),'OPERATOR_ARTIFACT_CHANGED:'+n);const observed=read(path.join(root,'observed-candidate-v2.json'));requireValue(observed.executionHash===digest(JSON.stringify(verifyV2(root))),'OBSERVED_CANDIDATE_EXECUTION_MISMATCH');}
async function grade(root:string,regrades?:string,options:{concurrency?:number;resumeGrade?:string;scope?:'all'|'infra-only'}={}){verifyOperatorArtifacts(root);const {c}=prepared(root),plan=loadPlan(root);const g=await gradeV2(root,c.measurement.c2,await judgeFor(c,plan),{regrades,concurrency:options.concurrency,resumeGrade:options.resumeGrade,...(options.scope?{scope:options.scope}:{})});return {id:g.id,kind:g.kind,mode:c.mode,qualification:g.qualification,planned:g.rows.length};}
function exportBundle(root:string,out:string,gradeId:string){
 verifyOperatorArtifacts(root);requireValue(out!==root&&!out.startsWith(root+path.sep),'EXPORT_INSIDE_SOURCE');requireValue(!fs.existsSync(out),'EXPORT_EXISTS');readGradeV2(root,gradeId);reportV2(root,gradeId);exportV2(root,out);
 for(const n of ['operator-v2.json','candidate-v2.json','observed-candidate-v2.json','operator-artifacts-v2.json'])fs.copyFileSync(path.join(root,n),path.join(out,n),fs.constants.COPYFILE_EXCL);
 const dir=path.join('grades-v2',gradeId),seal=read(path.join(root,dir,'sealed-grade-v2.json'));
 for(const n of [...Object.keys(seal.hashes),'sealed-grade-v2.json']){const to=path.join(out,dir,n);fs.mkdirSync(path.dirname(to),{recursive:true,mode:0o700});fs.copyFileSync(path.join(root,dir,n),to,fs.constants.COPYFILE_EXCL);fs.chmodSync(to,0o600);}
 reportV2(out,gradeId);return {directory:out,grade:gradeId};
}
export async function operatorCommand(args:string[]){
 const [command,...rest]=args,opts:Record<string,string>={};for(let i=0;i<rest.length;i+=2){requireValue(rest[i]?.startsWith('--')&&rest[i+1]&&!Object.hasOwn(opts,rest[i].slice(2)),'OPTION_PAIR_REQUIRED');opts[rest[i].slice(2)]=rest[i+1];}
 const allowed:Record<string,string[]>={prepare:['config'],all:['config'],run:['run'],resume:['run'],grade:['run','bundle','regrades','resume-grade','concurrency','scope'],report:['run','bundle','grade'],export:['run','bundle','grade','out'],stop:['run','reason']};requireValue(command in allowed,'Use measure-v2 prepare/all/run/resume/grade/report/export/stop');requireValue(Object.keys(opts).every(k=>allowed[command].includes(k)),'UNKNOWN_OPTION');
 if(command==='prepare'||command==='all'){
  requireValue(opts.config,'CONFIG_REQUIRED');const p=prepareOperator(opts.config);if(command==='prepare')return p;
  process.stderr.write(JSON.stringify({prepared:p})+'\n');const execution=await run(p.root);const g=await grade(p.root);return {...p,execution,grade:g.id,report:reportV2(p.root,g.id)};
 }
 requireValue(Boolean(opts.run)!==Boolean(opts.bundle),'RUN_OR_BUNDLE_REQUIRED');const root=opts.bundle?path.resolve(opts.bundle):rootFor(opts.run);
 if(command==='run')return run(root);
 if(command==='resume')return resume(root);
 if(command==='grade'){const scope=opts.scope??'all';requireValue(scope==='all'||scope==='infra-only','INVALID_GRADE_SCOPE');requireValue(!(scope==='infra-only'&&!opts.regrades),'INFRA_ONLY_REQUIRES_REGRADES');requireValue(!(scope==='infra-only'&&opts['resume-grade']),'GRADE_RESUME_WITH_SCOPE');requireValue(!(opts['resume-grade']&&opts.bundle),'BUNDLE_IS_READ_ONLY');requireValue(!(opts['resume-grade']&&opts.regrades),'GRADE_RESUME_WITH_REGRADES');return grade(root,opts.regrades,{concurrency:opts.concurrency===undefined?undefined:Number(opts.concurrency),resumeGrade:opts['resume-grade'],...(opts.scope===undefined?{}:{scope:scope as 'all'|'infra-only'})});}
 if(command==='report'){verifyOperatorArtifacts(root);requireValue(opts.grade,'GRADE_REQUIRED');return {mode:prepared(root).c.mode,validation:prepared(root).c.validation??null,report:reportV2(root,opts.grade)};}
 if(command==='export'){requireValue(opts.grade&&opts.out,'GRADE_AND_OUT_REQUIRED');return exportBundle(root,path.resolve(opts.out),opts.grade);}
 if(command==='stop'){requireValue(!opts.bundle,'BUNDLE_IS_READ_ONLY');if(fs.existsSync(path.join(root,'stop-request.json')))return {requested:true};save(path.join(root,'stop-request.json'),{id:randomUUID(),at:new Date().toISOString(),reason:opts.reason??'OPERATOR_STOP'});return {requested:true};}
 throw Error('UNKNOWN_COMMAND');
}
