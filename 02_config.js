import dotenv from "dotenv"
import neo4j from "neo4j-driver"
import {Pinecone} from "@pinecone-database/pinecone";
import {ChatGoogleGenerativeAI} from "@langchain/google-genai";
import {GoogleGenAI} from "@google/genai";



dotenv.config();

// NEO4J Configuration

const driver = neo4j.driver(
   process.env.NEO4J_URI,
   neo4j.auth.basic(process.env.NEO4J_USERNAME, process.env.NEO4J_PASSWORD)
)

// Pinecone

const pinecone = new Pinecone({apiKey:process.env.PINECONE_API_KEY});
const pineconeIndex = pinecone.index(process.env.PINECONE_INDEX_NAME)

// Gemini via LangChain — used for JSON tasks (classification, planning, formatting)
// thinkingBudget: 0 disables chain-of-thought so the response always has a text block.
// Without this, Gemini 2.5-flash sometimes returns ONLY a thinking block (empty text)
// which makes LangChain throw: "model output must contain either output text or tool calls"
const llm = new ChatGoogleGenerativeAI({
  model: "gemini-2.5-flash",
  apiKey: process.env.GEMINI_KEY,
  temperature: 0,
  thinkingConfig: { thinkingBudget: 0 },
});


// google genai SDK
const genai = new GoogleGenAI({
   apiKey:process.env.GEMINI_KEY
})


// Gemini embedding — returns a 3072-dim vector for a single text
async function embedText(text) {
  const response = await genai.models.embedContent({
    model: "gemini-embedding-001",
    contents: text,
  });
  // response.embeddings is an ARRAY (even for single text)
  // Each element has .values (the actual vector)
  return response.embeddings[0].values;
}

// Embed MULTIPLE texts → returns array of 3072-dim vectors
// NOTE: Gemini embedding API does NOT support true batch requests reliably.
// We call embedText() one-by-one with a small delay to stay within rate limits.
async function embedTexts(texts) {
  const vectors = [];
  for (const text of texts) {
    const vec = await embedText(text);
    vectors.push(vec);
    // Small pause between embedding calls to avoid rate-limit (429) errors
    await new Promise((r) => setTimeout(r, 200));
  }
  return vectors;
}


/**
 * Safely extract plain text from a LangChain LLM response.
 *
 * Handles all three formats Gemini can return:
 *   1. Plain string: response.content === "some text"
 *   2. Array of blocks (thinking model): [{type:"thinking",...}, {type:"text", text:"..."}]
 *   3. Empty / safety-filtered: response.content === "" or []
 *
 * Throws a descriptive error if no text content is found,
 * instead of letting downstream JSON.parse / .trim() fail cryptically.
 */
function extractText(content) {
  if (typeof content === "string") {
    if (content.trim().length === 0) throw new Error("LLM returned empty text response");
    return content.trim();
  }
  if (Array.isArray(content)) {
    const text = content
      .filter((b) => typeof b === "string" || b?.type === "text")
      .map((b) => (typeof b === "string" ? b : b.text))
      .join("\n")
      .trim();
    if (text.length === 0) throw new Error("LLM returned no text blocks (only thinking or empty)");
    return text;
  }
  throw new Error(`Unexpected LLM response content type: ${typeof content}`);
}

// close all connections when done
async function closeConnections() {
  await driver.close();
  console.log("All connection Closed");
}

export {driver, pinecone, pineconeIndex, llm, genai, embedText, embedTexts, extractText, closeConnections};
