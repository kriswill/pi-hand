// Serve just our two unpublished tarballs. Public Pi peers still come from npm.
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pkg from '../package.json' with {type:'json'};

const mode = process.argv[2];
assert(mode === 'full' || mode === 'trim', 'Pass full or trim');
const dest = resolve('dist/native',mode);
const home = await realpath(await mkdtemp(join(tmpdir(),'hand-native-')));
const project = join(home,'empty');
const env = { HOME:home, PATH:process.env.PATH, TMPDIR:home, BUN_INSTALL:join(home,'.bun'),
  PI_CODING_AGENT_DIR:join(home,'agent'), PI_OFFLINE:'1', npm_config_ignore_scripts:'true',
  npm_config_prefix:join(home,'npm'), npm_config_userconfig:join(home,'.npmrc'), npm_config_audit:'false', npm_config_fund:'false' };
async function run(cmd:string[], cwd=project, extra={}) {
  const child = Bun.spawn(cmd,{cwd,env:{...env,...extra},stdout:'pipe',stderr:'pipe',stdin:'ignore',timeout:180000});
  const [out,err,status] = await Promise.all([new Response(child.stdout).text(),new Response(child.stderr).text(),child.exited]);
  assert.equal(status,0,`${cmd[0]}: ${out}\n${err}`); return out;
}
const names = [pkg.name,`${pkg.name}-darwin-arm64`];
const manifests = await Promise.all(['pi-hand','native'].map(async id => JSON.parse(await run(['tar','-xOf',join(dest,id+'.tgz'),'package/package.json'],dest))));
const registry = Bun.serve({hostname:'127.0.0.1',port:0,fetch(req) {
  const path = decodeURIComponent(new URL(req.url).pathname.slice(1));
  const index = names.indexOf(path);
  if (index >= 0) {
    const m = manifests[index];
    return Response.json({name:m.name,'dist-tags':{latest:m.version},versions:{[m.version]:{...m,
      dist:{tarball:new URL(index ? '/native.tgz' : '/pi-hand.tgz',req.url).href}}}});
  }
  return ['native.tgz','pi-hand.tgz'].includes(path) ? new Response(Bun.file(join(dest,path))) : new Response(null,{status:404});
}});
try {
  await mkdir(project);
  await mkdir(join(env.BUN_INSTALL,'bin'),{recursive:true});
  await symlink(process.execPath,join(env.BUN_INSTALL,'bin/bun'));
  await writeFile(env.npm_config_userconfig,`@kriswill:registry=${registry.url}\n`);
  const spec = `${pkg.name}@${pkg.version}`;
  for (const manager of ['npm','bun']) {
    const bin = manager === 'npm' ? join(home,'npm/bin/pi-hand') : join(env.BUN_INSTALL,'bin/pi-hand');
    await run(manager === 'npm' ? ['npm','install','-g',spec] : ['bun','add','-g','--ignore-scripts',spec]);
    assert.equal((await run([bin,'--version'])).trim(),`pi-hand ${pkg.version}`);
    assert.match(await run([bin,'--self-test']),/Native frontend RPC check passed/);
    console.log(`${manager} global (${mode}): native launcher + Pi RPC passed`);
    console.log(await run(['bun','run','product'],process.cwd(),{TEST_LAUNCHER:bin}));
  }
  const pi = resolve('node_modules/.bin/pi');
  await run([pi,'install',`npm:${spec}`]);
  const installed = await run(['find',env.PI_CODING_AGENT_DIR,'-path','*/node_modules/@kriswill/pi-hand/package.json']);
  assert.equal(installed.trim().split('\n').length,1); assert(installed.includes('/node_modules/'));
  console.log(await run(['bun','run','smoke'],process.cwd(),{PI_HAND_TEST_PACKAGE:resolve(installed.trim(),'..'),PI_HAND_TEST_BIN:pi}));
  await run(['npm','install','--prefix',project,'--omit=optional',spec]);
  const out = await run([join(project,'node_modules/.bin/pi-hand'),'--self-test']);
  assert.match(out,/Native Pi RPC/); assert.doesNotMatch(out,/Native frontend RPC check passed/);
  console.log('No optional binary: JS fallback passed.');
} finally { registry.stop(true); await rm(home,{recursive:true,force:true}); }
