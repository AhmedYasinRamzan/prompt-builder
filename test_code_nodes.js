// Local unit test of the n8n Code nodes with mocked n8n globals.
const w = require(process.argv[2]);
const code = name => w.nodes.find(n => n.name === name).parameters.jsCode;
const run = (src, input, nodeRefs = {}) => {
  const $input = { first: () => ({ json: input }) };
  const $ = n => ({ first: () => ({ json: nodeRefs[n] }) });
  return new Function('$input', '$', src)($input, $);
};
let fails = 0;
const ok = (cond, msg) => { console.log((cond ? 'PASS ' : 'FAIL ') + msg); if (!cond) fails++; };

// Validate
let r = run(code('Validate & Build Request'), { body: { request: 'hi' } })[0].json;
ok(r.valid === false && r.statusCode === 400, 'short request rejected');
r = run(code('Validate & Build Request'), { body: { request: 'Write email to landlord', target: 'CLAUDE', round: 1, answers: [{ q: 'Tone?', a: 'Firm' }] } })[0].json;
ok(r.valid && r.target === 'claude', 'target normalized');
const u = JSON.parse(r.geminiBody.contents[0].parts[0].text);
ok(u.round === 1 && u.answers_to_your_questions.length === 1, 'answers passed');
ok(r.geminiBody.generationConfig.responseMimeType === 'application/json', 'json mode');
r = run(code('Validate & Build Request'), { body: JSON.stringify({ request: 'Plan a trip', target: 'xyz' }) })[0].json;
ok(r.valid && r.target === 'other', 'string body + unknown target');

// Parse
const ref = { 'Validate & Build Request': { target: 'chatgpt' } };
const g = obj => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] });
r = run(code('Parse & Guard'), g({ status: 'needs_info', questions: [{ q: 'Who?', options: ['A', 'B', 'C', 'D', 'E'] }], prompt: '', summary: '' }), ref)[0].json;
ok(r.response.status === 'needs_info' && r.response.questions[0].options.length === 4, 'questions capped');
r = run(code('Parse & Guard'), g({ status: 'ready', questions: [], prompt: ' ## Goal ', summary: 's' }), ref)[0].json;
ok(r.statusCode === 200 && r.response.prompt === '## Goal' && r.response.target === 'chatgpt', 'ready parsed');
r = run(code('Parse & Guard'), { error: { message: 'x' } }, ref)[0].json;
ok(r.response.status === 'error', 'api error handled');
r = run(code('Parse & Guard'), { candidates: [{ content: { parts: [{ text: 'not json' }] } }] }, ref)[0].json;
ok(r.response.status === 'error', 'bad json handled');
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
process.exit(fails ? 1 : 0);
