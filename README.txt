PROMPT BUILDER - SETUP & USE
============================

WHAT IT IS
A simple web page where anyone types what they need in plain words.
n8n + Gemini turns it into a strong prompt for ChatGPT, Claude, Gemini or Perplexity.

FILES
index.html, styles.css, app.js   -> the web page (open index.html in a browser)
prompt-builder.workflow.json     -> the n8n workflow (import into n8n)
build_workflow.js                -> regenerates the workflow JSON (edit the AI instructions here)
test_code_nodes.js               -> local tests for the workflow logic

SETUP (one time)
1. In n8n: Import prompt-builder.workflow.json.
2. Open the "Gemini" node and select your Gemini credential.
3. Save, then Activate/Publish the workflow.
4. In app.js, line 3: WEBHOOK_URL must match the Webhook node's Production URL.

HOW TO USE
1. Open index.html.
2. Describe your need, pick the AI, click "Build my prompt".
3. Answer up to 3 quick questions (or Skip).
4. Click Copy or "Open in <AI>".
   ChatGPT / Claude / Perplexity open with the prompt pre-filled.
   Gemini cannot be pre-filled: the prompt is copied, just press Ctrl+V.

CHANGE THE AI MODEL
In n8n, Gemini node URL: .../models/gemini-3.5-flash-lite:generateContent
Swap the model name if needed.

CHANGE HOW PROMPTS ARE WRITTEN
Edit META_PROMPT in build_workflow.js, run:  node build_workflow.js
then re-import the JSON (or paste the new text into the "Validate & Build Request" node).

TESTS
node test_code_nodes.js "./prompt-builder.workflow.json"
