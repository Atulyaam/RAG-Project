// =====================================================================
// build_graph_only.js — Run ONLY Step 2 (Neo4j) + Step 3 (Pinecone)
// =====================================================================
// Use this when entities are already cached in ./data/entities_cache.json
// and you just want to resume graph + vector store building.
//
// Usage: node build_graph_only.js
// =====================================================================

import fs from "fs";
import { buildGraph } from "./05_graphBuilder.js";
import { buildVectorStore } from "./06_vectorStore.js";
import { closeConnections } from "./02_config.js";

const CACHE_FILE = "./data/entities_cache.json";

async function run() {
  console.log("===========================================");
  console.log("   📦 Graph + Vector Store Builder");
  console.log("===========================================\n");

  // Load entities from cache
  if (!fs.existsSync(CACHE_FILE)) {
    console.error(`❌ No cache file found at: ${CACHE_FILE}`);
    console.error("   Run 07_runIndexing.js first to extract and cache entities.");
    process.exit(1);
  }

  const entities = JSON.parse(fs.readFileSync(CACHE_FILE, "utf-8"));
  console.log(`✅ Loaded ${entities.length} entities from cache.\n`);

  const startTime = Date.now();

  try {
    // Step 2: Neo4j Graph (auto-skips already-inserted movies)
    console.log("── STEP 2: Building Graph (Neo4j) ──");
    await buildGraph(entities);

    // Step 3: Pinecone Vector Store
    console.log("\n── STEP 3: Building Vector Store (Pinecone) ──");
    await buildVectorStore(entities);

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log("\n===========================================");
    console.log(`   ✅ Complete in ${elapsed}s`);
    console.log("===========================================");
  } catch (err) {
    console.error("\n❌ Failed:", err.message);
    console.error(err.stack);
  } finally {
    await closeConnections();
  }
}

run();
