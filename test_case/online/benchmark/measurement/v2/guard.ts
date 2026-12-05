/** Supplemental wire guard; isolation is primarily structural (targets never receive the plan). */
export class WireGuard {
  private visible='';
  constructor(private readonly futureTexts:string[],private readonly oracleCanaries:string[]=[]){ }
  expose(text:string){this.visible+='\n'+text;}
  assert(body:unknown){
    const wire=typeof body==='string'?body:JSON.stringify(body);
    for(const canary of this.oracleCanaries)if(canary&&wire.includes(canary))throw Error('ORACLE_WIRE_LEAK');
    // Short replies and repeated clauses are legitimate. Only reject a full, distinctive future
    // input absent from all already-visible content, never a short token or a common substring.
    for(const text of this.futureTexts)if(text.length>=16&&!this.visible.includes(text)&&wire.includes(text))throw Error('FUTURE_INPUT_WIRE_LEAK');
  }
}
