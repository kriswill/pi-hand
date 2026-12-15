import type { RequestBody, BashCall } from '../tests/fixture.ts';

export const opening = 'The third check is red. Can you fix the footer without breaking wide screens?';
export const followup = 'The footer shrank from 36 to 11 columns. Can you verify all three widths?';
const summary = 'Footer handoff: use compact labels below 40 columns. Verify 32, 40 and 80 columns.';
const check = `for width in 32 40 80; do
  if (( width < $(cat breakpoint.txt) )); then
    label='context 72%'
  else
    label='context 72%  •  shift+enter to queue'
  fi
  if (( \${#label} > width )); then
    echo "FAIL $width columns: label overflows"
    exit 1
  fi
  echo "PASS $width columns: $label"
done`;

// Pi 1.8 serializes compaction as one user text block. Split turns can
// carry a prior summary as well as the summary of the current turn.
const prefix = 'The conversation history before this point was compacted into the following summary:\n\n<summary>\n';
const split = '\n\n---\n\n**Turn Context (split turn):**\n\n';
function isHandoff({role, content}: {role: string; content: unknown}) {
  if (role !== 'user' || !Array.isArray(content) || content.length !== 1 || content[0]?.type !== 'text') return false;
  const text = content[0].text;
  return [summary, `No prior history.${split}${summary}`, `${summary}${split}${summary}`]
    .some(body => text === `${prefix}${body}\n</summary>`);
}

interface Scene { text: string; tool?: BashCall; input?: number }
// Select the next scene from the wire, not a timer or a mutable script cursor.
// No user input or tool output is interpolated into shell commands.
export function scene(body: RequestBody): Scene {
  if (!body.tools?.length) return { text: summary };
  const start = body.messages.findLastIndex(m => m.role === 'user');
  const content = body.messages[start]?.content;
  const prompt = typeof content === 'string' ? content : (content as {text?: string}[] | undefined)?.find(p => p.text)?.text;
  const results = body.messages.slice(start+1).filter(m => m.role === 'tool').map(m => JSON.stringify(m.content));
  const failed = {text:'I couldn’t verify the sample. Expand the shell output with **Ctrl+O**, then type `demo` to retry.'};
  if (prompt === followup) {
    if (!body.messages.slice(0,start).some(isHandoff))
      return {text:'The handoff was missing from the next request. Type `demo` to retry.'};
    if (!results.length) return { text:'The summary kept the **40-column breakpoint** and the three test widths. I’ll run the same check again.',
      tool:{description:'Test the compact, boundary and wide layouts',command:check} };
    if (![32,40,80].every(n => results[0]?.includes(`PASS ${n} columns`))) return failed;
    return {text:['## All three layouts fit', '', '| Width | Label | Result |','| ---: | :--- | :--- |',
      '| 32 | Compact | ✅ Pass |','| 40 | Full | ✅ Pass |','| 80 | Full | ✅ Pass |','',
      'Only the narrow layout changed. The full hint still fits at `40` columns.', '',
      '**Ctrl+O** inspect commands · `/status` usage · `demo` replay · `/quit` exit'].join('\n')};
  }
  if (prompt !== opening) return {text:'This is a scripted local demo. Type `demo` to replay or `/status` to see usage.'};
  if (!results.length) return {text:'The editor and timeline passed. I’ll reproduce the **narrow footer** failure first.',
    tool:{description:'Reproduce the overflow at 32 columns',command:`echo 24 > breakpoint.txt\n${check}`} };
  if (!results[0]?.includes('FAIL 32 columns')) return failed;
  if (results.length === 1) return {text:'At 32 columns the shortcut crowds out the meter. I’ll hide the shortcut below 40, not the meter.',
    tool:{description:'Adjust the sample breakpoint',command:'echo 40 > breakpoint.txt && cat breakpoint.txt'} };
  if (!results[1]?.includes('40')) return failed;
  return {input:3900, text:['### One change in `breakpoint.txt`','```diff','-24','+40','```',
    'Pi will now compact this run. The next request needs the breakpoint and the test widths.'].join('\n')};
}

export function showcase(body: RequestBody) {
  const {text,tool,input=420} = scene(body);
  const encode = (choices: unknown[], usage?: unknown) => new TextEncoder().encode(`data: ${JSON.stringify({
    id:'demo',object:'chat.completion.chunk',model:'fixture',created:1,choices,usage,
  })}\n\n`);
  const delta = (value: object, finish_reason: string | null = null) => encode([{index:0,delta:value,finish_reason}]);
  const frames = [delta({role:'assistant'}), ...Array.from(text.matchAll(/.{1,16}(?:\s|$)|\s+|.{1,16}/gu), m => delta({content:m[0]}))];
  if (tool) frames.push(delta({tool_calls:[{index:0,id:`demo_${crypto.randomUUID()}`,type:'function',
    function:{name:'bash',arguments:JSON.stringify(tool)}}]}));
  frames.push(delta({},tool?'tool_calls':'stop'), encode([],{prompt_tokens:input,completion_tokens:32,total_tokens:input+32}),
    new TextEncoder().encode('data: [DONE]\n\n'));
  let timer: ReturnType<typeof setTimeout>;
  return new Response(new ReadableStream({
    start(controller) {
      function send() {
        controller.enqueue(frames.shift()!);
        if (!frames.length) controller.close();
        else timer=setTimeout(send,65);
      }
      timer=setTimeout(send,body.tools?.length ? 420 : 1100);
    },
    cancel() { clearTimeout(timer); },
  }), {headers:{'Content-Type':'text/event-stream'}});
}
