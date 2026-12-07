import fs from 'node:fs';
import path from 'node:path';
import {digest} from '../../../online/benchmark/measurement/store.ts';
import {statuses} from '../../../online/benchmark/measurement/v2/scoring.ts';
export function put(root:string,name:string,value:unknown){const p=path.join(root,name);fs.mkdirSync(path.dirname(p),{recursive:true});fs.writeFileSync(p,JSON.stringify(value));return digest(fs.readFileSync(p));}
/** The synthetic package always contains the arms it is built with; omitting `arms` keeps all three. */
export function fixture(root:string,arms:('secretary'|'prokbot'|'pi')[]=['secretary','prokbot','pi']){
 const qids=['Q1','Q2','Q3','Q4'];
 const items=qids.map(qid=>({qid,instrument:'question',prompt:'Recall saved '+qid,capabilities:['M1-01'],family:'F1-fact-current',episode:'E',track:'R',load_tier:'short',reference:{required:['alpha'],optional:[],alternatives:[],noncontradiction:[],prohibited:[],uncertainty:{mode:'none',note:''},assumptions:[]},grading:{deterministic:[],semantic:[],mechanism:[]},resources:[],evidence_refs:[]}));
 const checkpoint={kind:'checkpoint',id:'CP',sequence:3};
 const hashes:Record<string,string>={};const input=(name:string,value:unknown)=>hashes[name]=put(root,name,value);
 input('b2/episodes/E.json',{timeline:[{kind:'input',id:'I',sequence:1,input_index:1,route:'user_message',text:'Saved a synthetic value.'},checkpoint],resources:[]});
 input('c2/package.json',{version:'fixture-c2'});input('c2/items.json',items);input('c2/rubrics.json',{version:'fixture-c2',status_vocabulary:statuses,controls_summary:{total:0},grading_order:[]});input('c2/controls/controls.json',{version:'fixture-c2',counts:{total:0},controls:[]});
 input('c2/branches.json',[{id:'B',stops_early:false,reaches_episode_end:true,branch_kind:'fixture',sandbox_fixtures:[],checkpoint_items:{CP:qids}}]);
 const branch={branch:'B',episode:'E',track:'R',load_tier:'short',stops_early:false,reaches_episode_end:true,branch_kind:'fixture',sandbox_fixtures:[],inputs_delivered:1,resources_visible:[],boundaries:[{id:'BD1',kind:'ordinary_maintenance_wait',after_inputs:1,sequence:2},{id:'BD2',kind:'process_restart',after_inputs:1,sequence:4}],checkpoints:[{checkpoint:'CP',after_inputs:1,probe_time:'2026-12-05',delivery_order:qids.map(qid=>({qid}))}],items:qids,item_count:4};
 const runs=arms.map(arm=>({run_id:arm,block:'block',branch:'B',arm,repeat:1}));
 const c3={'manifest.json':{version:'fixture-c3',effects:{}},'run-plan.json':{version:'fixture-c3',package:'fixture-c2',branches:[branch],cross_observations:[]},'block-schedule.json':{blocks:[{runs}]},'e1-plan.json':{runs,denominator:{branch_runs:arms.length,observations:4*arms.length}},'denominators.json':{e2:{branch_runs:arms.length,observations:4*arms.length}},'input-hashes.json':{hashes}};
 const files:Record<string,unknown>={};for(const [n,v] of Object.entries(c3))files['private/'+n]={sha256:put(root,'c3/'+n,v)};put(root,'c3/final-hashes.json',{files});
 const route={provider:'fixture',model:'scripted',endpoint:'http://127.0.0.1:1/chat/completions'};
 const config={schema:'measurement-operator-v2',mode:'fixture',measurement:{schema:'measurement-v2',phase:'E1',b2:'b2',c2:'c2',c3:'c3',work:route,judge:route}};put(root,'operator.json',config);return config;
}
