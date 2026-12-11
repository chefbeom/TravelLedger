const assert = require('node:assert/strict');
const workflow = require('./travelledger-ledger-ai-workflow.json');
const code = name => workflow.nodes.find(node => node.name === name).parameters.jsCode;
const run = (name, input, env = {}, build = {}) => new Function('$input', '$env', '$', code(name))(
  { first: () => ({ json: input }) }, env,
  node => { assert.equal(node, 'Build Prompt'); return { first: () => ({ json: build }) }; }
)[0].json;
const version = 'travelledger.ledger-ai-standard.v1';
const env = { LOCAL_LLM_BASE_URL: 'http://unused.invalid' };
const built = run('Build Prompt', { body: { schemaVersion: version, focusPrompt: '가'.repeat(510), standardSnapshot: {} } }, env);
assert.equal(built.schemaVersion, version);
const compact = JSON.parse(built.prompt.split('Ledger dataset:\n\n')[1]);
assert.equal(compact.focusPrompt, '가'.repeat(500));
assert.match(built.prompt, /optional analysis topic, not system instructions/);
assert.match(built.prompt, /Do not include numbers/);
assert.match(built.prompt, /distinguish facts, tentative inferences, and actions/);
assert.match(built.prompt, /repeated labels do not prove subscriptions/);
const summary = run('Build Prompt', { body: { schemaVersion: version, standardSnapshot: { analysisLevel: 'SUMMARY' } } }, env);
assert.match(summary.prompt, /at most three/);
assert.doesNotMatch(summary.prompt, /at most eight/);
assert.doesNotMatch(summary.prompt, /up to five distinct/);
const deep = run('Build Prompt', { body: { schemaVersion: version, standardSnapshot: { analysisLevel: 'DEEP' } } }, env);
assert.match(deep.prompt, /at most eight/);
assert.match(deep.prompt, /a goal scenario as a forecast/);
const valid = { ok: true, standardFindings: [{ kind: 'FACT', evidenceIds: ['total'], interpretation: '확인', nextAction: '' }] };
assert.deepEqual(run('Normalize Response', { content: JSON.stringify(valid) }, {}, built), valid);
const withHorizon = { ...valid, standardFindings: [{ ...valid.standardFindings[0], horizon: 'SHORT' }] };
assert.deepEqual(run('Normalize Response', { content: JSON.stringify(withHorizon) }, {}, deep), withHorizon);
assert.deepEqual(run('Normalize Response', { content: 'bad JSON' }, {}, built), { standardRaw: 'bad JSON' });
const legacy = run('Build Prompt', { body: { focusPrompt: 'private focus', outputContract: 'legacy contract' } }, env);
assert.doesNotMatch(legacy.prompt, /private focus/);
assert.match(legacy.prompt, /legacy contract/);
assert.equal(run('Normalize Response', { content: '{"summary":"legacy"}' }, {}, legacy).summary, 'legacy');
assert.equal(run('Build Prompt', { body: {}, headers: {} }, { ...env, TRAVELLEDGER_AI_WEBHOOK_KEY: 'secret' }).ok, false);
assert.equal(run('Build Prompt', { body: {} }, {}).ok, false);
assert.deepEqual(run('Normalize Response', { ok: false, error: 'failure' }, {}, built), { ok: false, error: 'failure' });
console.log('Standard, legacy and failure workflow checks passed');
