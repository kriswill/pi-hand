import { spawnSync } from 'node:child_process';
import type { Options } from './rpc.ts';

// The picker selects fixed Pi commands. Neither chat text nor provider output
// passes through this module; Pi owns the terminal and its normal profile.
export const providers = [
  { name: 'Anthropic Claude Pro/Max', description: 'Subscription · browser', args: ['anthropic'] },
  { name: 'Anthropic API key', description: 'Claude · Console', args: ['anthropic', '--api-key'] },
  { name: 'ChatGPT', description: 'OpenAI Codex · browser', args: ['openai-codex'] },
  { name: 'OpenAI', description: 'API key', args: ['openai', '--api-key'] },
  { name: 'Google', description: 'Gemini · API key', args: ['google', '--api-key'] },
];
export type Provider = typeof providers[number];
export const setupHint = 'No model selected. Use /login to connect a provider (Anthropic and others), then /model to choose a model. Never paste keys in chat.';
export function noModel(model?: { id: string; provider: string }) {
  return !model || (model.provider === 'unknown' && model.id === 'unknown');
}
export function signIn(config: Options, provider: Provider) {
  console.log(`Pi sign-in · ${provider.name} · Ctrl+C to cancel. Wait for Pi’s new prompt below before entering anything.`);
  const result = spawnSync(config.bin, [...(config.entry ? [config.entry] : []), 'auth', 'login', ...provider.args],
    { stdio: 'inherit', env: config.env, cwd: config.cwd });
  return result.status === 0;
}
