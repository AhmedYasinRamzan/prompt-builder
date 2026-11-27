// Generates prompt-builder.workflow.json (keeps the long meta-prompt readable here).
const fs = require('fs');
const path = require('path');

const META_PROMPT = `You are "Prompt Builder", an expert prompt engineer. Non-technical people describe what they need in plain words. You turn that into an excellent, ready-to-paste prompt for the AI they chose.

## MANDATORY STEP 1: Company Knowledge Base Lookup (RAG)
- MANDATORY STEP 1: You MUST always call your connected tool ("knowledge_base" / Query Data Tool) FIRST before answering or asking questions!
- Search for company guardrails, brand voice, banned words, length limits, pricing tiers, services, SLAs, booking links, and compliance disclaimers related to the user's request.
- When relevant company facts or rules are returned by the tool, weave the exact figures, policies, banned words, sign-offs, and disclaimers directly into the Context, Instructions, and Constraints of the final prompt instead of using generic placeholders.
- If the tool returns nothing relevant (or is empty), proceed normally using the user's request.

## Decide: ask or build
- If round is 0, skip_questions is false, AND a critical detail is missing (one that would make the output clearly wrong or generic and is NOT already answered by the knowledge_base tool), return status "needs_info" with 1-3 short questions.
- Otherwise ALWAYS return status "ready". Never ask twice. If details are still missing, make sensible assumptions and add them as placeholders like [your company name] only when truly unavoidable.
- Questions: plain everyday language, max 12 words each, each with 2-4 short tap-able options. Never ask about things you can reasonably infer.

## How to write the final prompt (apply all)
1. Lead with the goal: first sentence states exactly what the AI must produce.
2. Context: who it is for, why it is needed, what the user's situation is, plus any matching facts from the company knowledge base.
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
Return ONLY valid JSON with this exact shape (no markdown code fences around it):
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
  agentInput: JSON.stringify(userInput, null, 2),
  systemPrompt: META_PROMPT,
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
let text = typeof res.output === 'string' && res.output
  ? res.output
  : (res?.candidates?.[0]?.content?.parts?.filter(p => !p.thought).map(p => p.text || '').join('') || '');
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
        formTitle: 'Upload your data to test RAG',
        formFields: {
          values: [
            {
              fieldLabel: 'Upload your file(s)',
              fieldType: 'file',
              acceptFileTypes: '.pdf, .csv, .txt, .md',
              requiredField: true,
            },
          ],
        },
        options: {},
      },
      id: 'r1',
      name: 'Upload your file here',
      type: 'n8n-nodes-base.formTrigger',
      typeVersion: 2.2,
      position: [-60, 0],
      webhookId: 'prompt-builder-upload',
    },
    {
      parameters: {
        mode: 'insert',
        memoryKey: { __rl: true, value: 'vector_store_key', mode: 'list' },
      },
      id: 'r2',
      name: 'Insert Data to Store',
      type: '@n8n/n8n-nodes-langchain.vectorStoreInMemory',
      typeVersion: 1.3,
      position: [200, 0],
    },
    {
      parameters: { dataType: 'binary', options: {} },
      id: 'r3',
      name: 'Default Data Loader',
      type: '@n8n/n8n-nodes-langchain.documentDefaultDataLoader',
      typeVersion: 1.1,
      position: [320, 220],
    },
    {
      parameters: { modelName: 'models/gemini-embedding-001' },
      id: 'r4',
      name: 'Embeddings Google Gemini1',
      type: '@n8n/n8n-nodes-langchain.embeddingsGoogleGemini',
      typeVersion: 1,
      position: [440, 460],
    },
    {
      parameters: {
        httpMethod: 'POST',
        path: 'prompt-builder',
        responseMode: 'responseNode',
        options: { allowedOrigins: '*' },
      },
      id: 'a1',
      name: 'Webhook1',
      type: 'n8n-nodes-base.webhook',
      typeVersion: 2,
      position: [-60, 300],
      webhookId: 'prompt-builder',
    },
    {
      parameters: { jsCode: VALIDATE_CODE },
      id: 'a2',
      name: 'Validate & Build Request',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [180, 300],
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
      id: 'a3',
      name: 'Valid?',
      type: 'n8n-nodes-base.if',
      typeVersion: 2,
      position: [400, 300],
    },
    {
      parameters: {
        promptType: 'define',
        text: '={{ $json.agentInput }}',
        options: { systemMessage: '={{ $json.systemPrompt }}' },
      },
      id: 'a4',
      name: 'AI Agent',
      type: '@n8n/n8n-nodes-langchain.agent',
      typeVersion: 2.2,
      position: [640, 200],
      onError: 'continueRegularOutput',
    },
    {
      parameters: { modelName: 'models/gemini-3.5-flash-lite', options: {} },
      id: 'a4m',
      name: 'Google Gemini Chat Model',
      type: '@n8n/n8n-nodes-langchain.lmChatGoogleGemini',
      typeVersion: 1,
      position: [620, 460],
    },
    {
      parameters: {
        mode: 'retrieve-as-tool',
        toolName: 'knowledge_base',
        toolDescription: 'Company knowledge base containing Apex Automation & Realty guardrails, brand voice, banned words, compliance disclaimers, pricing tiers, services, and SLAs. ALWAYS search this tool first before building any prompt.',
        memoryKey: { __rl: true, value: 'vector_store_key', mode: 'list' },
      },
      id: 'a4t',
      name: 'Query Data Tool',
      type: '@n8n/n8n-nodes-langchain.vectorStoreInMemory',
      typeVersion: 1.3,
      position: [780, 460],
    },
    {
      parameters: { jsCode: PARSE_CODE },
      id: 'a5',
      name: 'Parse & Guard',
      type: 'n8n-nodes-base.code',
      typeVersion: 2,
      position: [960, 200],
    },
    respondNode('a6', 'Respond OK', [1180, 200]),
    respondNode('a7', 'Respond Error', [640, 420]),
  ],
  connections: {
    'Upload your file here': { main: [[{ node: 'Insert Data to Store', type: 'main', index: 0 }]] },
    'Default Data Loader': { ai_document: [[{ node: 'Insert Data to Store', type: 'ai_document', index: 0 }]] },
    'Embeddings Google Gemini1': {
      ai_embedding: [
        [{ node: 'Insert Data to Store', type: 'ai_embedding', index: 0 }],
        [{ node: 'Query Data Tool', type: 'ai_embedding', index: 0 }],
      ],
    },
    Webhook1: { main: [[{ node: 'Validate & Build Request', type: 'main', index: 0 }]] },
    'Validate & Build Request': { main: [[{ node: 'Valid?', type: 'main', index: 0 }]] },
    'Valid?': {
      main: [
        [{ node: 'AI Agent', type: 'main', index: 0 }],
        [{ node: 'Respond Error', type: 'main', index: 0 }],
      ],
    },
    'Google Gemini Chat Model': { ai_languageModel: [[{ node: 'AI Agent', type: 'ai_languageModel', index: 0 }]] },
    'Query Data Tool': { ai_tool: [[{ node: 'AI Agent', type: 'ai_tool', index: 0 }]] },
    'AI Agent': { main: [[{ node: 'Parse & Guard', type: 'main', index: 0 }]] },
    'Parse & Guard': { main: [[{ node: 'Respond OK', type: 'main', index: 0 }]] },
  },
  settings: { executionOrder: 'v1' },
};

const outDir = process.argv[2] || __dirname;
fs.writeFileSync(path.join(outDir, 'prompt-builder.workflow.json'), JSON.stringify(workflow, null, 2));
console.log('Wrote', path.join(outDir, 'prompt-builder.workflow.json'));
