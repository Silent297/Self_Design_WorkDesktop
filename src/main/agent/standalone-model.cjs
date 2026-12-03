const { setTimeout: wait } = require('node:timers/promises');
const { fail } = require('./host-storage.cjs');

const MAX_TEXT = 262144;
const SYSTEM = '你是学习工作台的助手。仅使用提供的业务工具。修改日程、待办和笔记时可生成提案，由用户在工作台审阅和确认。准确区分已创建提案与已执行变更。';

function createModel(config, definitions) {
  const { createOpenAICompatible } = require('@ai-sdk/openai-compatible');
  const { streamText, jsonSchema, isStepCount } = require('ai');
  const provider = createOpenAICompatible({ name: 'workdesktop', baseURL: config.baseURL, apiKey: config.apiKey, fetch: globalThis.fetch });
  const model = provider.chatModel(config.model);
  const tools = Object.fromEntries(definitions.map(spec => [spec.name, {
    description: spec.description, inputSchema: jsonSchema(spec.parameters),
  }]));
  return async ({ messages, signal, onDelta }) => {
    const result = streamText({ model, system: SYSTEM, messages, tools, maxOutputTokens: config.maxTokens,
      stopWhen: isStepCount(1), maxRetries: 0, abortSignal: signal, telemetry: { isEnabled: false } });
    let text = '';
    for await (const part of result.stream) {
      if (part.type === 'error' || part.type === 'tool-error') fail('HOST_ERROR');
      if (part.type === 'abort') fail('CANCELLED');
      if (part.type !== 'text-delta') continue;
      if (!part.text.isWellFormed() || text.length + part.text.length > MAX_TEXT) fail('HOST_ERROR');
      text += part.text;
      for (let offset = 0; offset < part.text.length;) {
        let end = Math.min(offset + 32000, part.text.length);
        if (end < part.text.length && /[\uD800-\uDBFF]/.test(part.text[end - 1])) end--;
        onDelta(part.text.slice(offset, end));
        offset = end;
      }
    }
    signal.throwIfAborted();
    const calls = await result.toolCalls;
    const response = await result.response;
    if (!response.messages.length || response.messages.some(message => message.role !== 'assistant') || (!text && !calls.length)) fail('HOST_ERROR');
    return { text, calls, messages: response.messages };
  };
}

function createSyntheticModel() {
  return async ({ messages, signal, onDelta }) => {
    const users = messages.filter(message => message.role === 'user');
    const text = users.at(-1).content;
    const last = messages.at(-1);
    const tool = text.match(/\[tool:([a-z][a-z0-9_]{2,63})\](?:\s*(\{[^]*\}))?/);
    if (last.role !== 'tool' && (tool || text.includes('[guard-probe]'))) {
      const toolName = tool?.[1] ?? 'workbench_guard_probe';
      let input;
      try { input = JSON.parse(tool?.[2] ?? '{}'); } catch { input = null; }
      const calls = [{ type: 'tool-call', toolCallId: 'synthetic-0', toolName, input }];
      return { text: '', calls, messages: [{ role: 'assistant', content: calls }] };
    }
    const answer = text.includes('[recall]') ? users.find(message => message.content.startsWith('remember:'))?.content || 'no marker'
      : text.includes('[guard-probe]') ? 'guard refused tool' : 'synthetic: ' + text;
    const characters = Array.from(answer);
    for (let i = 0; i < characters.length; i += 8) {
      signal.throwIfAborted();
      onDelta(characters.slice(i, i + 8).join(''));
      await wait(text.includes('[slow]') ? 100 : 5, undefined, { signal });
    }
    return { text: answer, calls: [], messages: [{ role: 'assistant', content: answer }] };
  };
}

module.exports = { createModel, createSyntheticModel };
