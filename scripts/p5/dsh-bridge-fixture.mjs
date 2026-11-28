import { setTimeout as wait } from 'node:timers/promises';

export const name = 'workdesktop-bridge-fixture';
export const inject = ['agents', 'sessionController', 'llm'];

export async function apply(ctx, { workspace, sessionId, llmModule }) {
  const model = { provider: 'workdesktop-fixture', id: 'deterministic', name: 'Bridge fixture', contextWindow: 32768 };
  const { createUserMessage, LlmAdapter } = await import(llmModule);
  class FixtureAdapter extends LlmAdapter {
    async listModels() { return [model]; }
    async *stream({ messages, signal }) {
      const userMessages = messages.filter(message => message.role === 'user' && message.source?.kind === 'user');
      const userText = message => message?.content.find(part => part.type === 'text')?.text;
      const recalling = userText(userMessages.at(-1)) === 'recall original context';
      const tail = recalling ? 'recall: ' + userText(userMessages[0]) : 'reply';
      yield { type: 'block-start', index: 0, blockType: 'text' };
      yield { type: 'text-delta', index: 0, text: 'fixture ' };
      await wait(1200, undefined, { signal });
      yield { type: 'text-delta', index: 0, text: tail };
      yield { type: 'block-end', index: 0, block: { type: 'text', text: 'fixture ' + tail } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
  ctx.llm.registerAdapter([model.provider], new FixtureAdapter());
  for (const id of [sessionId, 'session-bridge-excluded']) {
    await ctx.sessionController.create({ sessionId: id, cwd: workspace });
    await ctx.sessionController.selectModel({ sessionId: id, provider: model.provider, model: model.id });
  }
  const receive = async command => {
    if (command?.type !== 'bridge-fixture-prompt') return;
    try {
      const agent = ctx.agents.get(sessionId);
      agent.followup(createUserMessage({ source: { kind: 'user' }, content: [{ type: 'text', text: command.text }] }));
      await agent.whenIdle();
      process.send?.({ type: 'bridge-fixture-idle' });
    } catch {
      process.send?.({ type: 'bridge-fixture-failed' });
    }
  };
  ctx.effect(() => {
    process.on('message', receive);
    return () => process.off('message', receive);
  });
}
