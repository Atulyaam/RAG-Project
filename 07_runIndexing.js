// =====================================================================
// 7_runIndexing.js — RUNS THE COMPLETE INDEXING PIPELINE
// =====================================================================
// Command: npm run index -- ./data/movies.pdf
//
// NEW FLOW (only 20 API calls for 1000 movies):
//   Step 1: Upload PDF to Gemini → extract entities in batches of 50
//   Step 2: Build Neo4j graph from entities
//   Step 3: Build Pinecone vector store from entities
//
// No separate PDF parsing needed — Gemini reads PDF directly!
// =====================================================================

import { extractAllEntities } from "./04_entityExtractor.js";
import { buildGraph } from "./05_graphBuilder.js";
import { buildVectorStore } from "./06_vectorStore.js";
import { closeConnections } from "./02_config.js";
import fs from "fs";

async function runIndexing(pdfPath) {
  console.log("===========================================");
  console.log("   🎬 GraphRAG Indexing Pipeline");
  console.log("===========================================\n");

  const startTime = Date.now();

  try {
    // ── STEP 1: Upload PDF + Extract Entities (Gemini) ──
    // Skips extraction if cache file already exists (resume support)
    const CACHE_FILE = "./data/entities_cache.json";
    let entities;

    if (fs.existsSync(CACHE_FILE)) {
      console.log(`⏭️  Loading entities from cache: ${CACHE_FILE}`);
      entities = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
      console.log(`✅ Loaded ${entities.length} entities from cache.\n`);
    } else {
      console.log("── STEP 1: Extracting Entities (Gemini + PDF Upload) ──");
      entities = await extractAllEntities(pdfPath);
      fs.writeFileSync(CACHE_FILE, JSON.stringify(entities, null, 2));
      console.log(`💾 Entities cached to ${CACHE_FILE}`);
    }

    // ── STEP 2: Build Neo4j Graph ──
    console.log("\n── STEP 2: Building Graph (Neo4j) ──");
    await buildGraph(entities);

    // ── STEP 3: Build Vector Store ──
    // Reads the PDF directly, chunks it, embeds each chunk, and stores in Pinecone.
    console.log("\n── STEP 3: Building Vector Store (PDF → Pinecone) ──");
    await buildVectorStore(pdfPath);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log("\n===========================================");
    console.log(`   ✅ Indexing complete in ${elapsed}s`);
    console.log("===========================================");
  } catch (err) {
    console.error("\n❌ Indexing failed:", err.message);
    console.error(err.stack);
  } finally {
    await closeConnections();
  }
}

const pdfPath = "./data/movies.pdf";
if (!pdfPath) {
  console.error("Usage: node 7_runIndexing.js <path-to-pdf>");
  console.error("Example: node 7_runIndexing.js ./data/movies.pdf");
  process.exit(1);
}

runIndexing(pdfPath);
