import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {read,save,rootFor,verify,digest} from './store.ts';
import {prepare,runPair} from './runner.ts';
import {gradePair} from './grading.ts';
import {credential} from '../operator/transport.ts';
export function report(root:string,gradeId?:string) {
  const execution=verify(root),grades=path.join(root,'grades');
  const ids=fs.existsSync(grades)?fs.readdirSync(grades).filter(id=>fs.existsSync(path.join(grades,id,'grade.json'))).sort((a,b)=>read(path.join(grades,a,'grade.json')).createdAt.localeCompare(read(path.join(grades,b,'grade.json')).createdAt)):[];
  const selected=gradeId??ids[0];if(selected&&!ids.includes(selected))throw Error('UNKNOWN_GRADE');
  const grade=selected?read(path.join(grades,selected,'grade.json')):null;
  if(selected&&fs.readFileSync(path.join(grades,selected,'grade.json.sha256'),'utf8').trim()!==digest(fs.readFileSync(path.join(grades,selected,'grade.json'))))throw Error('GRADE_CHANGED');
  if(grade&&grade.execution!==digest(fs.readFileSync(path.join(root,'execution.json'))))throw Error('GRADE_EXECUTION_MISMATCH');
  return {schema:'measurement-report-v1',run:execution.id,grade:selected??null,allGrades:ids,qualification:grade?.qualification??null,
    arms:execution.arms.map((a:any)=>({name:a.name,planned:3,answered:a.events.filter((e:any)=>e.questionId&&e.answer).length,
      graded:grade?.questions.filter((q:any)=>q.arm===a.name&&['PASS','PARTIAL','FAIL'].includes(q.status)).length??0,
      failure:a.failure,questions:execution.timeline.filter((q:any)=>q.type==='question').map((q:any)=>grade?.questions.find((r:any)=>r.arm===a.name&&r.id===q.id)??{id:q.id,status:a.events.some((e:any)=>e.questionId===q.id)?'UNGRADED':'NOT_EXECUTED'})})),
    cost:execution.cost,limitations:['Native defaults; distinct from historical capacity groups.','C16 and architecture ranking not established.']};
}
export async function measurementCommand(args:string[]) {
  const [command,...rest]=args;const opts:Record<string,string>={};for(let i=0;i<rest.length;i+=2){if(!rest[i].startsWith('--')||!rest[i+1])throw Error('OPTION_PAIR_REQUIRED');opts[rest[i].slice(2)]=rest[i+1];}
  if(command==='prepare')return prepare(read(path.resolve(opts.config)));
  const root=opts.bundle?path.resolve(opts.bundle):rootFor(opts.run);
  if(opts.bundle && ['run','stop'].includes(command))throw Error('BUNDLE_IS_READ_ONLY');
  if(command==='run')return runPair(root,credential('workload',true));
  if(command==='grade'){
    verify(root);const config=read(path.join(root,'config.json'));
    return gradePair(root,read(path.resolve(opts.controls)),{endpoint:config.endpoint,model:config.model,key:credential('judge')});
  }
  if(command==='report')return report(root,opts.grade);
  if(command==='stop'){save(path.join(root,'stop-request.json'),{id:randomUUID(),at:new Date().toISOString()});return {requested:true};}
  if(command==='export'){verify(root);const out=path.resolve(opts.out);if(out===root||out.startsWith(root+path.sep))throw Error('EXPORT_INSIDE_SOURCE');if(fs.existsSync(out))throw Error('EXPORT_EXISTS');fs.cpSync(root,out,{recursive:true,filter:p=>!['pg','target','database-private.json'].includes(path.basename(p))});verify(out);return {directory:out};}
  throw Error('Use measure prepare/run/grade/report/export/stop');
}
