// Run with Bun. Build only first-party code into the frontend. Pi stays on
// disk beside the public package so its loaders, themes and WASM still work.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import pkg from '../package.json' with {type:'json'};

const [dest, mode] = process.argv.slice(2);
assert(process.platform === 'darwin' && process.arch === 'arm64', 'Pilot requires Apple silicon');
assert(['full','trim'].includes(mode));
const stage = mkdtempSync(join(dest,'.native-'));
const name = `${pkg.name}-darwin-arm64`;
try {
  const result = await Bun.build({ entrypoints:['tui/native.ts'], target:'bun', outdir:stage,
    define:{PI_HAND_COMPILED:'true'}, plugins:[{name:'installed Pi peers', setup(build) {
      build.onResolve({filter:/^@earendil-works\/(pi-tui|pi-coding-agent)$/}, ({path}) => ({path,namespace:'peer'}));
      build.onLoad({filter:/.*/,namespace:'peer'}, ({path}) => ({loader:'js', resolveDir:process.cwd(), contents:`
        import {createRequire} from 'node:module';
        import {${path.endsWith('pi-tui') ? 'peerTui' : 'peerAgent'} as entry} from './tui/layout.ts';
        module.exports = createRequire(entry)(entry);` }));
    }}] });
  if (!result.success) throw new AggregateError(result.logs, 'Native frontend bundle failed');
  execFileSync('bun',['build','--compile','--no-compile-autoload-dotenv','--no-compile-autoload-bunfig','--compile-autoload-package-json',
    ...(mode === 'trim' ? ['--trim'] : []), join(stage,'native.js'), `--outfile=${join(stage,'pi-hand')}`], {stdio:'inherit'});
  const manifest = {name,version:pkg.version,private:true,os:['darwin'],cpu:['arm64'],license:pkg.license,
    files:['pi-hand','LICENSE.md','THIRD_PARTY_NOTICES.md']};
  for (const file of manifest.files.slice(1)) copyFileSync(file,join(stage,file));
  writeFileSync(join(stage,'package.json'),JSON.stringify(manifest,null,2));
  const [packed] = JSON.parse(execFileSync('npm',['pack','--ignore-scripts','--json'],{cwd:stage}));
  assert.deepEqual(packed.files.map(f=>f.path).sort(),[...manifest.files,'package.json'].sort());
  renameSync(join(stage,packed.filename),resolve(dest,'native.tgz'));
  console.log(`${name} (${mode}): ${packed.size} packed bytes`);
} finally { rmSync(stage,{recursive:true,force:true}); }
