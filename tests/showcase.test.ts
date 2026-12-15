import { expect, test } from 'bun:test';
import { followup, scene } from '../tui/showcase.ts';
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
