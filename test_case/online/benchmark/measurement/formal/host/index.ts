import {requireThat as check} from "../../../io.ts";
import {build,open,plan,run} from "./units.ts";
export {safe} from "./store.ts";
export async function unitCommand(args:string[]){
 const [cmd,batch,digest,arg]=args;
 if(cmd==="build"&&args.length===1)return build();
 if(cmd==="plan"&&args.length===2)return plan(batch);
 check(args.length>=3&&args.length<=4&&/^[a-f0-9]{64}$/.test(digest),"UNIT_USAGE");
 if(cmd==="run")return run(batch,digest,Number(arg??216));
 throw Error("UNIT_USAGE");
}
