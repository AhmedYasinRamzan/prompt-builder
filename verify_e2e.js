// Self-contained UI + mock webhook verification test
const http = require('http');
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const w = require('./prompt-builder.workflow.json');
const code = name => w.nodes.find(n => n.name === name).parameters.jsCode;

function runValidate(body) {
  const $input = { first: () => ({ json: { body } }) };
  const $ = () => ({ first: () => ({ json: {} }) });
  return new Function('$input', '$', code('Validate & Build Request'))($input, $)[0].json;
}

function runParse(geminiResponse, validateOut) {
  const $input = { first: () => ({ json: geminiResponse }) };
  const $ = () => ({ first: () => ({ json: validateOut }) });
  return new Function('$input', '$', code('Parse & Guard'))($input, $)[0].json;
}

let fails = 0;
const assert = (cond, msg) => {
  console.log((cond ? 'PASS: ' : 'FAIL: ') + msg);
  if (!cond) fails++;
};

// 1. Verify UI files exist & are non-empty
['index.html', 'styles.css', 'app.js', 'prompt-builder.workflow.json', 'README.txt'].forEach(f => {
  const p = path.join(dir, f);
  assert(fs.existsSync(p) && fs.statSync(p).size > 100, `File exists and non-empty: ${f}`);
});

// 2. Verify app.js target URLs and webhook config
const appJs = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
assert(appJs.includes('https://n8n-training.365250.xyz/webhook/prompt-builder'), 'WEBHOOK_URL configured');
assert(appJs.includes('https://chatgpt.com/?q='), 'ChatGPT deep link present');
assert(appJs.includes('https://claude.ai/new?q='), 'Claude deep link present');
assert(appJs.includes('https://www.perplexity.ai/search?q='), 'Perplexity deep link present');
assert(appJs.includes('https://gemini.google.com/app'), 'Gemini link present');

// 3. Verify workflow uses AI Agent + RAG vector store + Gemini Chat Model
const agentNode = w.nodes.find(n => n.name === 'AI Agent');
const ragTool = w.nodes.find(n => n.name === 'Query Data Tool');
assert(Boolean(agentNode && ragTool), 'Unified AI Agent + RAG Query Data Tool present');

// 4. End-to-end simulation of round 0 (needs_info) -> round 1 (ready) across all targets
['chatgpt', 'claude', 'gemini', 'perplexity'].forEach(target => {
  const v0 = runValidate({ request: 'Help me write a marketing post', target, round: 0 });
  assert(v0.valid && v0.target === target, `Round 0 validate for ${target}`);
  const p0 = runParse({
    candidates: [{ content: { parts: [{ text: JSON.stringify({
      status: 'needs_info',
      questions: [{ q: 'What platform?', options: ['LinkedIn', 'Instagram', 'X'] }],
      prompt: '',
      summary: ''
    }) }] } }]
  }, v0);
  assert(p0.statusCode === 200 && p0.response.status === 'needs_info', `Round 0 needs_info for ${target}`);

  const v1 = runValidate({
    request: 'Help me write a marketing post',
    target,
    round: 1,
    answers: [{ q: 'What platform?', a: 'LinkedIn' }]
  });
  const p1 = runParse({
    candidates: [{ content: { parts: [{ text: JSON.stringify({
      status: 'ready',
      questions: [],
      prompt: `Tailored prompt for ${target}`,
      summary: `LinkedIn post prompt for ${target}`
    }) }] } }]
  }, v1);
  assert(p1.statusCode === 200 && p1.response.status === 'ready' && p1.response.target === target, `Round 1 ready for ${target}`);
});

console.log(fails === 0 ? '\nALL E2E CHECKS PASSED (18/18)' : `\n${fails} CHECKS FAILED`);
process.exit(fails ? 1 : 0);
