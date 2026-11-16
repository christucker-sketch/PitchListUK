// Build reviewable production artifacts locally; never uploads a version.
import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync,execFileSync} from 'node:child_process';
const root=process.cwd(),dir='C:/Users/ChrisT/findpitches-private/launch-2026-11-16/release';
const wrangler='C:/Users/ChrisT/AppData/Local/npm-cache/_npx/b34d16bfa8dfb2c4/node_modules/wrangler/bin/wrangler.js';
const parse=p=>JSON.parse(fs.readFileSync(p,'utf8').replace(/^\s*\/\/.*$/gm,''));
fs.mkdirSync(dir,{recursive:true});
const artifacts=[];
for(const [role,file] of [['customer','operations/findpitches-catalogue/production/wrangler.site.jsonc'],['catalogue','operations/findpitches-catalogue/wrangler.jsonc'],['monitor','operations/findpitches-catalogue/production/wrangler.monitor.jsonc']]){
 const source=parse(file),base=path.dirname(path.resolve(file));
 source.main=path.resolve(base,source.main);if(source.assets)source.assets.directory=path.resolve(base,source.assets.directory);
 source.kv_namespaces=source.kv_namespaces.map(b=>({...b,id:'00000000000000000000000000000000'}));
 if(source.d1_databases)source.d1_databases=source.d1_databases.map(b=>({...b,database_id:b.database_id.startsWith('REPLACE_')?'00000000-0000-0000-0000-000000000000':b.database_id,...(b.migrations_dir?{migrations_dir:path.resolve(base,b.migrations_dir)}:{})}));
 const config=dir+'/'+role+'-dry-run.json',out=dir+'/'+role;fs.writeFileSync(config,JSON.stringify(source,null,2));
 const result=spawnSync(process.execPath,[wrangler,'deploy','--dry-run','--config',config,'--outdir',out],{encoding:'utf8',timeout:120000});
 fs.writeFileSync(dir+'/'+role+'-build.log',(result.stdout??'')+(result.stderr??''));if(result.status!==0)throw Error(role+'_dry_run_failed');
 for(const name of fs.readdirSync(out)){const p=out+'/'+name;if(fs.statSync(p).isFile())artifacts.push({role,file:name,bytes:fs.statSync(p).size,sha256:crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')});}
}
const live=JSON.parse(fs.readFileSync(path.dirname(dir)+'/live-version.json','utf8'));
const delta=execFileSync('git',['diff','--name-only','dae1b6f0','--','platform/findpitches-v3/customer-*.mjs','web/findpitches-v3-web'],{encoding:'utf8'}).trim().split(/\r?\n/).filter(Boolean);
const manifest={at:new Date().toISOString(),build_only:true,production_uploads:0,production_resource_creation:0,placeholder_ids_for_local_build_only:true,rollback_worker:'findpitches-v3-customer-production',rollback_version:live.id,source_commit:execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim(),includes_uncommitted_readiness_changes:true,customer_code_delta_files:delta,artifacts,release_gates:['create actual production catalogue storage and populate reviewed fresh export','upload customer version without traffic; compare actual bindings/runtime','explicit owner approval before production application upload or traffic switch'],rollback_command:'wrangler versions deploy '+live.id+'@100% --name findpitches-v3-customer-production --yes'};
fs.writeFileSync('docs/findpitches-recovery-release-manifest-2026-11-16.json',JSON.stringify(manifest,null,2)+'\n');console.log(JSON.stringify(manifest));
