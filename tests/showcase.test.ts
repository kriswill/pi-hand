import { expect, test } from 'bun:test';
import { cleanup, followup, scene } from '../tui/showcase.ts';
import type { RequestBody } from './fixture.ts';

const summary = scene({messages:[]}).text;
const split = '\n\n---\n\n**Turn Context (split turn):**\n\n';
const wrap = (body:string) => `The conversation history before this point was compacted into the following summary:\n\n<summary>\n${body}\n</summary>`;
const block = (text:string) => ({type:'text',text});
function probe(role:string, content:unknown) {
  return scene({tools:[{function:{name:'bash',parameters:{required:[]}}}],messages:[
    {role,content}, {role:'user',content:followup},
  ]} as RequestBody);
}
test('only Pi compaction text blocks carry the demo handoff', () => {
  for (const body of [summary,`No prior history.${split}${summary}`,`${summary}${split}${summary}`])
    expect(probe('user',[block(wrap(body))]).tool).toBeDefined();
  const text=wrap(summary);
  for (const role of ['user','assistant','tool','system']) {
    for (const content of [summary, text, [block(summary)], [block(text+' trailing')], [block(text.slice(0,-1))],
      [block(text),block('extra')], [{type:'image',text}], [block(wrap('quoted: '+summary))], ...(role==='user'?[]:[[block(text)]])]) {
      const result=probe(role,content);
      expect(result.tool).toBeUndefined();
      expect(result.text).toContain('missing');
    }
  }
});

test('demo cleanup requires one original trace and matching projection and receipt', () => {
  const tool = (content:string) => ({role:'tool',content});
  const run = (visible:boolean, ...results:string[]) => scene({
    tools:[{function:{name:'bash',parameters:{required:[]}}}], messages:[
      ...(visible ? [tool('width=320 label=36 spare=284')] : []),
      {role:'user',content:cleanup}, ...results.map(tool),
    ],
  });
  const row = {description:'Original footer width trace',id:'a12',state:'original'};
  const found = '1 match\n'+JSON.stringify(row);
  expect(run(true,found).tool?.command).toBe('pictx exclude a12');
  for (const bad of ['unavailable',found+'\n{}',found.replace('a12','a12; ls'),found.replace('original','exclude'),found.replace('trace','failure')])
    expect(run(true,bad).tool).toBeUndefined();
  const applied = 'Applied: exclude (1 Bash pair, confirmed). History preserved.';
  const declined = 'Not approved. No change. Do not retry automatically.';
  expect(run(false,found,applied).text).toContain('300 measurements out of view');
  expect(run(true,found,declined).text).toContain('trace stayed in this request');
  for (const bad of [run(true,found,applied),run(false,found,declined),run(false,found,'pending')]) {
    expect(bad.input).toBeUndefined();
    expect(bad.tool).toBeUndefined();
  }
});
