import fs from 'node:fs';
import path from 'node:path';
// Optional arithmetic over already saved responses. No reservations, billing API or dispatch decisions.
export function approximateCost(directory:string,rates?:{input:number;output:number;cacheRead:number}) {
  let input=0,output=0,cache=0,observed=0,unknown=0;
  const visit=(dir:string)=>{for(const name of fs.readdirSync(dir)){
    if(['target','pg','home'].includes(name))continue;
    const file=path.join(dir,name),st=fs.lstatSync(file);if(st.isDirectory()){visit(file);continue;}
    if(!name.endsWith('.response'))continue;
    try{let usage:any;for(const line of fs.readFileSync(file,'utf8').split(/\r?\n/))if(line.startsWith('data:'))try{const frame=JSON.parse(line.slice(5));if(frame.usage)usage=frame.usage;}catch{}
      if(!usage||!Number.isFinite(usage.prompt_tokens)||!Number.isFinite(usage.completion_tokens)){unknown++;continue;}
      input+=usage.prompt_tokens;output+=usage.completion_tokens;cache+=Math.min(usage.prompt_tokens,usage.prompt_tokens_details?.cached_tokens??0);observed++;
    }catch{unknown++;}
  }};
  try{visit(directory);}catch{return {approximateUSD:null,basis:'UNKNOWN'};}
  return {approximateUSD:rates&&observed?((input-cache)*rates.input+cache*rates.cacheRead+output*rates.output)/1e6:null,
    inputTokens:input,outputTokens:output,observed,unknown,basis:'ROUGH_CATALOGUE_ESTIMATE_NOT_BILLING'};
}
