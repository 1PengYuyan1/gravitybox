import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('1.3.0 集成收口: usage-types.ts 思考档位正则统一从 model-identity.ts 单一事实源导入（零重复）', async () => {
  const usageTypes = await readFile(join(root, 'src/usage-types.ts'), 'utf8');
  assert.doesNotMatch(usageTypes, /const\s+THINKING_EFFORT_SUFFIX_TOKENS\s*=/, 'usage-types.ts 不得再本地定义 THINKING_EFFORT_SUFFIX_TOKENS');
  assert.doesNotMatch(usageTypes, /xhigh\|xlow/, 'usage-types.ts 不得残留思考档位 token 字面量');
  assert.doesNotMatch(usageTypes, /extra\[\\s-\]\*high/, 'usage-types.ts 不得残留展示档位正则字面量');
  for (const name of ['THINKING_EFFORT_SUFFIX_RE', 'TIERED_OR_THINKING_EFFORT_SUFFIX_RE', 'THINKING_EFFORT_DISPLAY_TOKENS']) {
    assert.match(usageTypes, new RegExp(`\\b${name}\\b[\\s\\S]*from '\\./model-identity\\.js'`), `${name} 必须从 model-identity.js 导入`);
  }
});

test('1.3.0 集成收口: model-identity 单一事实源覆盖长后缀优先与 tiered 组合', async () => {
  const mi = await import('../dist/model-identity.js');
  const strip = id => id.replace(mi.TIERED_OR_THINKING_EFFORT_SUFFIX_RE, '');
  assert.equal(strip('gemini-3-pro-tiered-xhigh'), 'gemini-3-pro');
  assert.equal(strip('claude-opus-4-5-extra-high'), 'claude-opus-4-5');
  assert.equal(strip('gemini-2-5-flash-thinking-low'), 'gemini-2-5-flash');
  assert.equal('gemini-3-pro-max'.replace(mi.THINKING_EFFORT_SUFFIX_RE, ''), 'gemini-3-pro');
  const paren = new RegExp(`\\s*[（(]\\s*(?:${mi.THINKING_EFFORT_DISPLAY_TOKENS})\\s*[）)]\\s*$`, 'i');
  for (const label of ['Gemini 3 Pro (XHigh)', 'Gemini 3 Pro (extra high)', 'Gemini 3 Pro（Extra_Low）', 'Gemini 3 Pro (xhigh)']) {
    assert.equal(label.replace(paren, ''), 'Gemini 3 Pro', label);
  }
});
