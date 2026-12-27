import { existsSync } from 'node:fs';
import { resolve, delimiter } from 'node:path';
import { spawnSync } from 'node:child_process';
const [command,...args]=process.argv.slice(2);
if(!['start','exec'].includes(command))throw Error('Use start or exec with the local demo project.');
let projectFound=false;
for(let i=0;i<args.length;i++){
 if(args[i]==='--project'){projectFound=true;if(args[++i]!=='demo-community-shop')throw Error('This helper only permits demo-community-shop.');}
 else if(args[i].startsWith('--project=')){projectFound=true;if(args[i]!=='--project=demo-community-shop')throw Error('This helper only permits demo-community-shop.');}
}
if(!projectFound)throw Error('Explicit --project demo-community-shop required.');
const env={...process.env},candidates=[process.env.JAVA_HOME,resolve('.local-tools/java21')].filter(Boolean);
let validJava=false;
for(const home of [...candidates,null]){
 const binary=home?resolve(home,'bin/java'):'java';if(home&&!existsSync(binary))continue;
 const check=spawnSync(binary,['-version'],{encoding:'utf8',timeout:10000});
 const major=Number((check.stderr+check.stdout).match(/version "(\d+)/)?.[1]||0);
 if(check.status===0&&major>=21){if(home){env.JAVA_HOME=home;env.PATH=resolve(home,'bin')+delimiter+(env.PATH||'');}validJava=true;break;}
}
if(!validJava)throw Error('Java 21+ required. Install it or set JAVA_HOME; local .local-tools/java21 is also supported.');
const result=spawnSync(process.execPath,[resolve('node_modules/firebase-tools/lib/bin/firebase.js'),`emulators:${command}`,...args],{stdio:'inherit',env});
if(result.error)throw result.error;process.exitCode=result.status??1;
