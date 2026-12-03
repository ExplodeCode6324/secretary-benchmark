// Invoked only by the owned runtime administrator with docker exec, outside native shell sessions.
import fs from "node:fs";
import os from "node:os";
import {createHash} from "node:crypto";
const hash=x=>createHash("sha256").update(x).digest("hex");
const must=(v,c)=>{if(!v)throw Error("PROKBOT_V9_CONTEXT_"+c);};
export function attestAgentsMounts(text) {
  const root='/data/runtime/host-data/agents';
  const rows=text.trim().split('\n').filter(Boolean).map(line=>({line,point:line.split(' ')[4].replace(/\\([0-7]{3})/g,(_,n)=>String.fromCharCode(parseInt(n,8))),options:line.split(' ')[5].split(',')}));
  const overlap=rows.filter(r=>r.point!=='/'&&(r.point===root||r.point.startsWith(root+'/')||root.startsWith(r.point+'/')));
  must(overlap.length===1&&overlap[0].point===root&&overlap[0].options.includes('ro'),'READONLY_AGENTS_MOUNT');
  return {mountPoint:root,options:overlap[0].options,mountSha256:hash(overlap[0].line),overlappingMountPoints:overlap.map(r=>r.point)};
}
export function attest(selected, policy) {
  const files=[];
  for(const [p,pin] of Object.entries(policy.guard.runtimeFiles)) {
    let st;try{st=fs.lstatSync(p);}catch(e){must(pin.error==="ENOENT"&&e.code==="ENOENT","MISSING_PIN");files.push({path:p,absent:true});continue;}
    must(!pin.error&&fs.realpathSync(p)===pin.real,"PATH");
    const type=st.isSymbolicLink()?"symlink":st.isFile()?"file":st.isDirectory()?"directory":"other";
    must(type===pin.type,"TYPE");
    if(pin.children)must(JSON.stringify(fs.readdirSync(p).sort())===JSON.stringify(pin.children),"STARTUP_CHILDREN");
    const sha256=pin.sha256?hash(fs.readFileSync(p)):null;must(sha256===(pin.sha256??null),"SOURCE_PIN");
    files.push({path:p,real:pin.real,type,sha256,dev:st.dev,ino:st.ino});
  }
  const processes=[],desktop=[],listenerOwners=[];
  const listeners=selected?['/proc/net/tcp','/proc/net/tcp6'].flatMap(p=>fs.readFileSync(p,'utf8').split('\n').slice(1).filter(Boolean).map(line=>line.trim().split(/\s+/)).filter(row=>Number.parseInt(row[1]?.split(':')[1],16)===9222+selected.windowIndex&&row[3]==='0A').map(row=>({inode:row[9],address:row[1]}))):[];
  must(os.userInfo().uid===0&&os.userInfo().homedir==='/root','PASSWORD_DATABASE_HOME');
  for(const pid of fs.readdirSync('/proc').filter(n=>/^\d+$/.test(n))) {
    let argv,raw;try{argv=fs.readFileSync(`/proc/${pid}/cmdline`,'utf8').split('\0').filter(Boolean);raw=fs.readFileSync(`/proc/${pid}/environ`,'utf8');}catch{continue;}
    const env=Object.fromEntries(raw.split('\0').filter(Boolean).map(x=>{const i=x.indexOf('=');return [x.slice(0,i),x.slice(i+1)];}));
    if(selected){
      if((env.DISPLAY===`:${selected.windowIndex}`||env.DISPLAY===`:${selected.windowIndex}.0`||argv.includes(`:${selected.windowIndex}`))&&argv.some(a=>/\/(?:Xvfb|Xorg|openbox|x11vnc|chrome|chromium)$/.test(a)))desktop.push({pid:Number(pid),argvSha256:hash(JSON.stringify(argv)),display:env.DISPLAY??null});
      if(listeners.length)for(const fd of fs.readdirSync(`/proc/${pid}/fd`)){
        let target;try{target=fs.readlinkSync(`/proc/${pid}/fd/${fd}`);}catch{continue;}
        const listener=listeners.find(l=>target===`socket:[${l.inode}]`);if(!listener)continue;
        must(argv.some(a=>/\/(?:chrome|chromium)$/.test(a))&&argv.includes(`--remote-debugging-port=${9222+selected.windowIndex}`)&&[ `:${selected.windowIndex}`, `:${selected.windowIndex}.0`].includes(env.DISPLAY),'CDP_OWNER');
        listenerOwners.push({pid:Number(pid),inode:listener.inode,argvSha256:hash(JSON.stringify(argv))});
      }
    }
    if(!argv.includes('/exec-daemon/index.js'))continue;
    const port=Number(argv[argv.indexOf('--port')+1]);
    must(env.HOME==='/root'&&env.PATH===policy.guard.actualChild.path&&!env.SHELL,'STARTUP_ENV');
    must(!Object.keys(env).some(k=>/^(?:BASH_ENV|ENV|SHELLOPTS|BASHOPTS|RIPGREP_CONFIG_PATH|NODE_OPTIONS|SAND_DESKTOP_UNIT_LIB|CURSOR_AGENT_STORE_FILES_DIR|CURSOR_AGENT_STORE_SHARED_PATHS|SUDO_ASKPASS|CURSOR_ASKPASS_SOCKET|CURSOR_ASKPASS_SECRET)$/.test(k)||k.startsWith('BASH_FUNC_')||k.startsWith('LD_')),'INJECTED_ENV');
    must(!Object.keys(env).some(k=>/^(?:CURL_HOME|XDG_CONFIG_HOME|http_proxy|https_proxy|all_proxy|no_proxy|HTTP_PROXY|HTTPS_PROXY|ALL_PROXY|NO_PROXY|CURL_CA_BUNDLE|SSL_CERT_FILE|SSL_CERT_DIR)$/.test(k)),'CURL_ENV');
    must(!env.__CURSOR_SANDBOX_ENV_RESTORE||env.__CURSOR_SANDBOX_ENV_RESTORE===policy.guard.restore,'RESTORE');
    const expected=policy.guard.daemonArgv.map(a=>a==='<daemonPort>'?String(port):a==='<ptyPort>'?String(port===1337?1338:13600+port-14000):a);
    if(port===1337)expected.splice(11,0,'--pty-auth-token','local-pty');
    must((port===1337||port>14001)&&JSON.stringify(argv)===JSON.stringify(expected),'DAEMON_ARGV');
    const executableLink=fs.readlinkSync(`/proc/${pid}/exe`),executableSha256=hash(fs.readFileSync(`/proc/${pid}/exe`));
    must(executableLink===policy.guard.daemonProcessExecutable.link&&executableSha256===policy.guard.daemonProcessExecutable.sha256,'DAEMON_EXECUTABLE');
    const stat=fs.readFileSync(`/proc/${pid}/stat`,'utf8');
    processes.push({pid:Number(pid),processStartTicks:stat.slice(stat.lastIndexOf(')')+2).split(' ')[19],port,executableLink,executableSha256,argvSha256:hash(JSON.stringify(argv)),envSha256:hash(raw),restore:env.__CURSOR_SANDBOX_ENV_RESTORE??null,cwd:fs.realpathSync(`/proc/${pid}/cwd`)});
  }
  must(processes.length>0,'NO_DAEMON');
  let windowOwner=null;
  if(selected){
    const matches=processes.filter(p=>p.port===selected.daemonPort);
    must(matches.length===1&&selected.daemonPort===14000+selected.windowIndex&&matches[0].cwd==='/workspace','SELECTED_DAEMON');
    const tokenFile=`/tmp/sand-window-tokens.d/${selected.windowIndex}`,st=fs.lstatSync(tokenFile);
    const token=fs.readFileSync(tokenFile,'utf8'),ownerTokenSha256=hash(token),bootstrapCommandSha256=hash(`/usr/local/bin/start-window ${selected.windowIndex} ${token}`);
    must(st.isFile()&&!st.isSymbolicLink()&&st.nlink===1&&ownerTokenSha256===selected.ownerTokenSha256&&bootstrapCommandSha256===selected.bootstrapCommandSha256,'WINDOW_OWNER');
    windowOwner={path:tokenFile,ownerTokenSha256,bootstrapCommandSha256,daemonPort:matches[0].port,daemonPid:matches[0].pid,daemonProcessStartTicks:matches[0].processStartTicks};
    must(matches[0].restore===policy.guard.restore,'SECONDARY_RESTORE');
    must(fs.lstatSync(`/tmp/.X11-unix/X${selected.windowIndex}`).isSocket()&&desktop.length>0,'SELECTED_DESKTOP');
    must(listeners.every(l=>listenerOwners.some(p=>p.inode===l.inode)),'CDP_LISTENER_UNOWNED');
  }
  const agentsMount=attestAgentsMounts(fs.readFileSync('/proc/self/mountinfo','utf8'));
  return {files,processes,desktop,windowOwner,cdp:{port:selected?9222+selected.windowIndex:null,listenerAbsent:listeners.length===0,listeners,owners:listenerOwners},passwordDatabaseHome:'/root',selected:selected??null,agentsMount,agentsMountSha256:agentsMount.mountSha256,at:new Date().toISOString()};
}
export function readCli(encoded){const input=JSON.parse(Buffer.from(encoded,'base64').toString('utf8'));process.stdout.write(JSON.stringify(attest(input.selected,input.policy))+'\n');}
