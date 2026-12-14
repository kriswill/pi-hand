import { canReview, reviewBatch, type Batch } from './batch.ts';
import { exclusionGrant } from './grant.ts';
import { isDeepStrictEqual } from 'node:util';
import type { ContextEvent, ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { kind, readView, validSummary, type Decision } from './projection.ts';
import type { Helper } from './pictx.ts';

export const proposalHint = 'To propose one change alone, use pictx exclude ID, summarize ID TEXT, or restore ID (model edits only). Never assume approval.';
const receipt = 'Proposal queued for pre-call validation, not an approval. Check pictx inspect before relying on it.';
type View = ReturnType<typeof readView>;
type Pending = { decision: Decision | Batch; session: string; leaf: string; call: string; command: string };

function parse(view: View, command: string, batches: boolean): Decision | Batch | undefined {
  if (batches && /^pictx exclude [\w-]{1,64}(?: [\w-]{1,64}){1,2}$/.test(command)) {
    const ids = command.split(' ').slice(2);
    if (new Set(ids).size !== ids.length || ids.some(id => !view.pairs.has(id) || view.manual.has(id) || view.active.has(id))) return;
    return { v: 2, action: 'exclude', origin: 'model', authorization: 'confirmed',
      targets: ids.map(id => ({ id, digest: view.pairs.get(id)!.digest })) };
  }
  const match = /^pictx (exclude|summarize|restore) ([\w-]{1,64})(?: (.+))?$/.exec(command);
  if (!match) return;
  const [, op, id, text] = match;
  const pair = view.pairs.get(id!);
  if (!pair || view.manual.has(pair.id) || view.groups.has(pair.id)) return;
  const current = view.active.get(pair.id);
  const base = { v: 1 as const, id: pair.id, digest: pair.digest };
  if (op === 'restore' && !text && current?.origin === 'model') return { ...base, action: 'restore' };
  if (current) return;
  if (op === 'exclude' && !text) return { ...base, action: 'exclude' };
  if (op === 'summarize' && validSummary(text) && !/[\p{Cf}\p{Zl}\p{Zp}]/u.test(text))
    return { ...base, action: 'summary', text, author: 'model' };
}

function uniqueCall(view: View, p: Pending) {
  const row = view.rows.find(r => r.id === p.leaf);
  if (!row?.original || row.message.role !== 'assistant' || row.message.stopReason !== 'toolUse') return false;
  const calls = row.message.content.filter(c => c.type === 'toolCall');
  if (calls.length !== 1 || calls[0]!.id !== p.call || calls[0]!.name !== 'bash' ||
      calls[0]!.arguments.command !== p.command) return false;
  return !view.rows.some(r => r.id !== p.leaf && r.message.role === 'assistant' &&
    r.message.content.some(c => c.type === 'toolCall' && c.id === p.call));
}

export function setupProposals(pi: ExtensionAPI, enabled: () => boolean) {
  const grant = exclusionGrant();
  const batches = (ctx: ExtensionContext) => pi.getFlag('hand-batch') === true && canReview(pi, ctx);
  let pending: Pending | undefined;
  let epoch = 0;
  const expire = () => { grant.clear(); pending = undefined; epoch++; };
  pi.on('agent_start', expire);
  pi.on('session_start', expire);
  pi.on('session_tree', expire);
  pi.on('session_shutdown', expire);
  pi.on('session_before_compact', expire);
  pi.on('session_compact', expire);
  pi.on('agent_settled', expire);
  const allowed = (ctx: ExtensionContext) => enabled() && ctx.hasUI && ctx.isProjectTrusted() &&
    !ctx.signal?.aborted && !ctx.hasPendingMessages() && pi.getActiveTools().includes('bash');
  async function permission(args: string, ctx: ExtensionContext) {
    expire();
    if (args === 'revoke') return ctx.ui.notify('Grant and pending proposal revoked.', 'info');
    try {
      await grant.authorize(args, ctx, () => allowed(ctx));
    } catch { ctx.ui.notify('Grant unavailable. Check /hand context verify.', 'warning'); }
  }
  const offer: Helper = async (command, call, ctx, signal) => {
    const reject = { content: [{ type: 'text' as const, text: 'No proposal: invalid, unavailable or protected. Do not retry automatically.' }],
      isError: true, details: undefined };
    if (pending) { expire(); return reject; }
    if (!allowed(ctx) || signal?.aborted || !call) return reject;
    const manager = ctx.sessionManager;
    const view = readView(manager);
    const decision = parse(view, command, batches(ctx));
    const session = manager.getSessionId(), leaf = manager.getLeafId();
    if (!decision || !session || !leaf) return reject;
    const p = { decision, session, leaf, call, command };
    if (!uniqueCall(view, p)) return reject;
    pending = p;
    return { content: [{ type: 'text', text: receipt }], details: undefined, isError: false };
  };

  async function commit(messages: ContextEvent['messages'], ctx: ExtensionContext) {
    const p = pending;
    pending = undefined; // A retry never consumes the same authorization twice.
    if (!p) return false;
    const version = epoch, manager = ctx.sessionManager;
    const resultId = manager.getLeafId();
    const decision = p.decision;
    const verify = () => {
      if (!allowed(ctx) || version !== epoch || manager.getSessionId() !== p.session ||
          !resultId || manager.getLeafId() !== resultId) return;
      const last = manager.getBranch().at(-1);
      if (last?.type !== 'message' || last.id !== resultId || last.parentId !== p.leaf) return;
      const r = last.message;
      if (r.role !== 'toolResult' || r.toolCallId !== p.call || r.toolName !== 'bash' || r.isError !== false ||
          !isDeepStrictEqual(r.content, [{ type: 'text', text: receipt }])) return;
      const view = readView(manager);
      if (!uniqueCall(view, p) || !isDeepStrictEqual(parse(view, p.command, batches(ctx)), decision) ||
          !isDeepStrictEqual(view.rows.map(row => row.message), messages)) return;
      return view;
    };
    const stale = () => { ctx.ui.notify('Context proposal expired; no change. A fresh proposal is required.', 'warning'); return false; };
    const view = verify();
    if (!view) return stale();
    if (decision.v === 2) {
      grant.clear();
      if (!await reviewBatch(ctx, decision, view.pairs)) return false;
      if (!verify()) return stale();
      pi.appendEntry(kind, decision);
      ctx.ui.notify(`Model context saved: batch exclude (${decision.targets.length}) · /hand context undo`, 'info');
      return true;
    }
    const pair = view.pairs.get(decision.id)!;
    const effect = decision.action === 'summary' ? `Replace output with model summary: ${JSON.stringify(decision.text)}` :
      decision.action === 'exclude' ? 'Omit the call and output from requests.' : 'Restore original call and output.';
    const prompt = `Model proposal: ${decision.action} ${pair.id} + ${pair.result}?\n` +
      `${pair.bytes} bytes · Description (untrusted): ${JSON.stringify(pair.description)}\n${effect}\n` +
      'History stays on this branch. /hand context undo reverses the change. Type yes to confirm.';
    const delegated = grant.consume(ctx, decision, p.leaf);
    if (!delegated && await ctx.ui.input(prompt, 'yes', { signal: ctx.signal }) !== 'yes') return false;
    if (!verify()) return stale();
    const authorization = delegated ? 'delegated' : 'confirmed';
    pi.appendEntry(kind, { ...decision, origin: 'model', authorization });
    ctx.ui.notify(`Model context saved: ${decision.action} ${decision.id} (${authorization}) · /hand context undo`, 'info');
    return true;
  }
  return { offer, commit, permission };
}
