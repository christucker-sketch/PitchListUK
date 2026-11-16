import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath, pathToFileURL} from 'node:url';

const runner = fileURLToPath(new URL('../../operations/findpitches-catalogue/staging-subscription-check.mjs', import.meta.url));
const site = 'https://findpitches-catalogue-staging-site.ctucker.workers.dev';
function fixture(t, state = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fp-stripe-check-'));
  t.after(() => fs.rmSync(dir, {recursive:true, force:true}));
  const stateFile = path.join(dir, 'stripe-test-private.json');
  fs.writeFileSync(stateFile, JSON.stringify({generation:'fixture-only', site, ...state}));
  const mock = path.join(dir, 'mock.mjs');
  fs.writeFileSync(mock, `
import fs from 'node:fs';
globalThis.fetch = async (url, options = {}) => {
  const route = new URL(url).pathname;
  fs.appendFileSync(process.env.FP_REQUESTS, JSON.stringify({route,method:options.method??'GET'})+'\\n');
  if (process.env.FP_FAIL_PORTAL==='1' && route==='/v1/billing_portal/configurations') return Response.json({error:{code:'parameter_missing'}},{status:400});
  if (process.env.FP_FAIL_DELETE==='1' && options.method==='DELETE' && route.startsWith('/v1/customers/')) return Response.json({error:{code:'api_error'}},{status:500});
  if (process.env.FP_DEFAULT_PORTAL==='1' && route==='/v1/billing_portal/configurations/bpc_fixture') {
    if (new URLSearchParams(options.body).get('active')==='false') return Response.json({error:{type:'invalid_request_error'}},{status:400});
    return Response.json({id:'bpc_fixture',livemode:false,is_default:true,active:true,features:{customer_update:{enabled:false},invoice_history:{enabled:false},payment_method_update:{enabled:false},subscription_cancel:{enabled:false},subscription_update:{enabled:false}},login_page:{enabled:false}});
  }
  if (route.startsWith('/preview/')) return Response.json({error:'fixture_failure'},{status:503});
  if (options.method==='DELETE') return Response.json({id:route.split('/').at(-1),deleted:true});
  const id = route.includes('configurations')?'bpc_fixture':route.includes('webhook_endpoints')?'we_fixture':route.includes('prices')?'price_fixture':'prod_fixture';
  return Response.json({id,livemode:false,secret:'whsec_fixture_not_a_real_secret_123456'});
};`);
  const requests = path.join(dir, 'requests.jsonl');
  return {
    dir,
    state: () => JSON.parse(fs.readFileSync(stateFile, 'utf8')),
    requests: () => fs.existsSync(requests) ? fs.readFileSync(requests,'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [],
    run: (args, env = {}) => spawnSync(process.execPath, ['--import',pathToFileURL(mock).href,runner,...args,'--state',dir], {
      encoding:'utf8',timeout:10000,
      env:{...process.env,SITE_URL:site,STRIPE_TEST_KEY:'sk_test_fixture_not_real',SITE_OPERATOR_TOKEN:'fixture_operator',FP_REQUESTS:requests,...env},
    }),
  };
}

test('rejects lookalike staging hosts, live keys and mixed operations before any provider request', t => {
  const f = fixture(t);
  for (const [args, env] of [
    [['--setup'],{SITE_URL:'https://another-staging.ctucker.workers.dev'}],
    [['--setup'],{STRIPE_TEST_KEY:'sk_live_fixture_not_real'}],
    [['--setup','--teardown'],{}],
  ]) {
    const r = f.run(args,env);
    assert.equal(r.status,2,r.stderr);
  }
  assert.deepEqual(f.requests(),[]);
});

test('portal setup failure is fatal and retains created object IDs for cleanup', t => {
  const f = fixture(t);
  const r = f.run(['--setup'],{FP_FAIL_PORTAL:'1'});
  assert.equal(r.status,2,r.stderr);
  assert.match(r.stderr,/portal_setup_failed/);
  assert.equal(f.state().product_id,'prod_fixture');
  assert.equal(f.state().price_id,'price_fixture');
  assert.equal(f.state().webhook_id,undefined);
  assert.ok(!f.requests().some(r=>r.route.includes('webhook_endpoints')));
});

test('incomplete setup cannot silently skip portal or signed webhook validation', t => {
  const f = fixture(t,{price_id:'price_fixture'});
  const r = f.run(['--run']);
  assert.equal(r.status,2,r.stderr);
  assert.match(r.stderr,/complete --setup/);
  assert.deepEqual(f.requests(),[]);
});

test('failed customer deletion preserves its ID and makes teardown fail visibly', t => {
  const f = fixture(t,{accounts:{subscriber:{stripe_customer_id:'cus_fixture'}}});
  const r = f.run(['--teardown'],{FP_FAIL_DELETE:'1'});
  assert.equal(r.status,2,r.stderr);
  assert.equal(f.state().accounts.subscriber.stripe_customer_id,'cus_fixture');
  assert.equal(f.state().accounts.subscriber.cleanup_error,'customer_delete_failed');
});

test('run cleanup failure is recorded in report and retryable private state', t => {
  const f = fixture(t,{price_id:'price_fixture',portal_id:'bpc_fixture',webhook_id:'we_fixture',webhook_secret:'whsec_fixture_not_a_real_secret_123456',accounts:{subscriber:{stripe_customer_id:'cus_fixture'}}});
  const out = path.join(f.dir,'report.json');
  const r = f.run(['--run','--out',out],{FP_FAIL_DELETE:'1'});
  assert.equal(r.status,1,r.stderr);
  const report = JSON.parse(fs.readFileSync(out,'utf8'));
  assert.equal(report.result,'failed');
  assert.deepEqual(report.cleanup_failures,['subscriber']);
  assert.equal(f.state().accounts.subscriber.stripe_customer_id,'cus_fixture');
});

test('teardown checkpoints cleanup, deactivates owned portal and will not reuse archived state', t => {
  const f = fixture(t,{product_id:'prod_fixture',price_id:'price_fixture',portal_id:'bpc_fixture',webhook_id:'we_fixture',webhook_secret:'whsec_fixture_not_a_real_secret_123456',accounts:{subscriber:{stripe_customer_id:'cus_fixture'}}});
  const r = f.run(['--teardown']);
  assert.equal(r.status,0,r.stderr);
  assert.equal(f.state().accounts.subscriber.stripe_customer_id,undefined);
  assert.equal(f.state().accounts.subscriber.stripe_customer_deleted,true);
  assert.equal(f.state().webhook_id,undefined);
  assert.equal(f.state().portal_deactivated,true);
  assert.equal(f.state().price_archived,true);
  assert.equal(f.state().product_archived,true);
  assert.ok(f.requests().some(r=>r.route==='/v1/billing_portal/configurations/bpc_fixture'));
  const before=f.requests().length;
  assert.equal(f.run(['--setup']).status,2);
  assert.equal(f.run(['--teardown']).status,0);
  assert.equal(f.requests().length,before);
});

test('default test portal is neutralized without changing account defaults or blocking price cleanup', t => {
  const f=fixture(t,{product_id:'prod_fixture',price_id:'price_fixture',portal_id:'bpc_fixture'});
  const result=f.run(['--teardown'],{FP_DEFAULT_PORTAL:'1'});
  assert.equal(result.status,0,result.stderr);
  assert.equal(f.state().portal_deactivated,undefined);
  assert.equal(f.state().portal_neutralized,true);
  assert.equal(f.state().price_archived,true);
  assert.equal(f.state().product_archived,true);
  assert.ok(f.requests().every(r=>!r.route.includes('configurations')||r.route.endsWith('/bpc_fixture')));
});
