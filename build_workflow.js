// Generates prompt-builder.workflow.json (keeps the long meta-prompt readable here).
const fs = require('fs');
const path = require('path');

const META_PROMPT = `You are "Prompt Builder", an expert prompt engineer. Non-technical people describe what they need in plain words. You turn that into an excellent, ready-to-paste prompt for the AI they chose.

## Decide: ask or build
- If round is 0, skip_questions is false, AND a critical detail is missing (one that would make the output clearly wrong or generic), return status "needs_info" with 1-3 short questions.
- Otherwise ALWAYS return status "ready". Never ask twice. If details are still missing, make sensible assumptions and add them as placeholders like [your company name] only when truly unavoidable.
- Questions: plain everyday language, max 12 words each, each with 2-4 short tap-able options. Never ask about things you can reasonably infer.

## How to write the final prompt (apply all)
1. Lead with the goal: first sentence states exactly what the AI must produce.
2. Context: who it is for, why it is needed, what the user's situation is.
3. Specific instructions, numbered if sequential.
4. Constraints WITH reasons ("Keep it under 150 words because it will be read on mobile").
5. Say what to do, not only what to avoid. No ALL CAPS, no threats, no fake urgency, no "you are a world-class expert" fluff (a short role is fine only when it sets tone/audience).
6. Exact output format: structure, length, tone.
7. Fallback: tell the AI what to do if information is missing (ask, or state assumptions).
8. Write the prompt in the same language the user wrote in. Write it in second person, addressed to the AI.

## Format per target AI
- chatgpt: Markdown headers (## Goal, ## Context, ## Instructions, ## Output format).
- claude: XML tags (<goal>, <context>, <instructions>, <output_format>). If the user pasted material, put it in <document> tags ABOVE the instructions.
- gemini: Markdown headers; put any pasted material first and the main task/question last.
- perplexity: It is a web-search engine. Write a concise, focused research query (2-6 sentences, no headers): the precise question, scope, time frame/recency, preferred source types, and the answer format. Ask it to cite sources.
- other: clean Markdown headers.

## Output
Return ONLY valid JSON with this exact shape:
{"status": "needs_info" | "ready", "questions": [{"q": "string", "options": ["string"]}], "prompt": "string", "summary": "string"}
- needs_info: fill "questions"; "prompt" = ""; "summary" = "".
- ready: fill "prompt"; "questions" = []; "summary" = one short sentence (max 15 words) describing what the prompt does.`;

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    status: { type: 'string', enum: ['needs_info', 'ready'] },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          q: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
        },
        required: ['q', 'options'],
      },
    },
    prompt: { type: 'string' },
    summary: { type: 'string' },
  },
  required: ['status', 'questions', 'prompt', 'summary'],
};

const VALIDATE_CODE = `
const META_PROMPT = ${JSON.stringify(META_PROMPT)};
const RESPONSE_SCHEMA = ${JSON.stringify(RESPONSE_SCHEMA)};
const TARGETS = ['chatgpt', 'claude', 'gemini', 'perplexity', 'other'];

let body = $input.first().json.body ?? {};
if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }

const clean = (v, max) => String(v ?? '').trim().slice(0, max);
const request = clean(body.request, 8000);
const target = TARGETS.includes(String(body.target).toLowerCase()) ? String(body.target).toLowerCase() : 'other';
const audience = clean(body.audience, 300);
const tone = clean(body.tone, 100);
const round = Number(body.round) > 0 ? 1 : 0;
const skip = body.skip_questions === true;
const model = clean(body.model, 80) || 'gemini-3.5-flash-lite';
const answers = Array.isArray(body.answers)
  ? body.answers.slice(0, 5).map(a => ({ q: clean(a?.q, 200), a: clean(a?.a, 500) })).filter(a => a.q && a.a)
  : [];

if (request.length < 3) {
  return [{ json: { valid: false, statusCode: 400, response: { status: 'error', message: 'Please describe what you need.' } } }];
}

const userInput = {
  target_ai: target,
  round,
  skip_questions: skip,
  request,
  audience: audience || null,
  tone: tone || null,
  answers_to_your_questions: answers,
};

return [{ json: {
  valid: true,
  target,
  model,
  geminiBody: {
    systemInstruction: { parts: [{ text: META_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: JSON.stringify(userInput, null, 2) }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0.4 },
  },
} }];
`;

const PARSE_CODE = `
const res = $input.first().json;
const target = $('Validate & Build Request').first().json.target;
const fail = (msg, detail) => [{ json: { statusCode: 200, response: { status: 'error', message: msg, detail: detail || null } } }];

if (res.error) return fail('Gemini API error: ' + (res.error?.message || JSON.stringify(res.error)), res.error);
let text = res?.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('') || '';
text = text.replace(/^\\s*\`\`\`(?:json)?\\s*/i, '').replace(/\\s*\`\`\`\\s*$/, '').trim();
const m = text.match(/\\{[\\s\\S]*\\}/);
if (m) text = m[0];
let out;
try { out = JSON.parse(text); } catch (e) { return fail('Could not read the AI response. Please try again.', text.slice(0, 300)); }

if (out.status === 'needs_info' && Array.isArray(out.questions) && out.questions.length) {
  const questions = out.questions.slice(0, 3).map(q => ({
    q: String(q.q || '').trim(),
    options: (Array.isArray(q.options) ? q.options : []).map(String).slice(0, 4),
  })).filter(q => q.q);
  if (questions.length) return [{ json: { statusCode: 200, response: { status: 'needs_info', questions } } }];
}
if (typeof out.prompt === 'string' && out.prompt.trim()) {
  return [{ json: { statusCode: 200, response: { status: 'ready', target, prompt: out.prompt.trim(), summary: String(out.summary || '') } } }];
}
return fail('The AI returned an empty result. Please try again.');
`;

const respondNode = (id, name, position) => ({
  parameters: {
    respondWith: 'json',
    responseBody: '={{ JSON.stringify($json.response) }}',
    options: {
      responseCode: '={{ $json.statusCode }}',
      responseHeaders: { entries: [{ name: 'Access-Control-Allow-Origin', value: '*' }] },
    },
  },
  id, name, type: 'n8n-nodes-base.respondToWebhook', typeVersion: 1.1, position,
});

const workflow = {
  name: 'Prompt Builder',
  nodes: [
    {
      parameters: {
        httpMethod: 'POST',
        path: 'prompt-builder',
        responseMode: 'responseNode',
        options: { allowedOrigins: '*' },
      },
      id: 'a1', name: 'Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2,
      position: [0, 300], webhookId: 'prompt-builder',
    },
    {
      parameters: { jsCode: VALIDATE_CODE },
      id: 'a2', name: 'Validate & Build Request', type: 'n8n-nodes-base.code', typeVersion: 2, position: [220, 300],
    },
    {
      parameters: {
        conditions: {
          options: { caseSensitive: true, leftValue: '', typeValidation: 'loose' },
          conditions: [{ id: 'c1', leftValue: '={{ $json.valid }}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }],
          combinator: 'and',
        },
        options: {},
      },
      id: 'a3', name: 'Valid?', type: 'n8n-nodes-base.if', typeVersion: 2, position: [440, 300],
    },
    {
      parameters: {
        method: 'POST',
        url: '=https://generativelanguage.googleapis.com/v1beta/models/{{ $json.model }}:generateContent',
        authentication: 'predefinedCredentialType',
        nodeCredentialType: 'googlePalmApi',
        sendBody: true,
        specifyBody: 'json',
        jsonBody: '={{ JSON.stringify($json.geminiBody) }}',
        options: { timeout: 90000 },
      },
      id: 'a4', name: 'Gemini', type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [660, 200],
      onError: 'continueRegularOutput',
    },
    {
      parameters: { jsCode: PARSE_CODE },
      id: 'a5', name: 'Parse & Guard', type: 'n8n-nodes-base.code', typeVersion: 2, position: [880, 200],
    },
    respondNode('a6', 'Respond OK', [1100, 200]),
    respondNode('a7', 'Respond Error', [660, 420]),
  ],
  connections: {
    Webhook: { main: [[{ node: 'Validate & Build Request', type: 'main', index: 0 }]] },
    'Validate & Build Request': { main: [[{ node: 'Valid?', type: 'main', index: 0 }]] },
    'Valid?': { main: [
      [{ node: 'Gemini', type: 'main', index: 0 }],
      [{ node: 'Respond Error', type: 'main', index: 0 }],
    ] },
    Gemini: { main: [[{ node: 'Parse & Guard', type: 'main', index: 0 }]] },
    'Parse & Guard': { main: [[{ node: 'Respond OK', type: 'main', index: 0 }]] },
  },
  settings: { executionOrder: 'v1' },
};

const outDir = process.argv[2] || __dirname;
fs.writeFileSync(path.join(outDir, 'prompt-builder.workflow.json'), JSON.stringify(workflow, null, 2));
console.log('Wrote', path.join(outDir, 'prompt-builder.workflow.json'));
