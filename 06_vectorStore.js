// =====================================================================
// 06_vectorStore.js — STEP 3: PDF Chunks → Embeddings → Pinecone
// =====================================================================
//
// WHY embed the PDF directly instead of entity descriptions?
//   Entity text = clean but loses original wording & context.
//   PDF chunks  = raw source text — preserves every detail.
//
// CHUNKING STRATEGY:
//   Each movie in the PDF is already separated by "----------" lines.
//   We use those natural movie-block boundaries as chunks.
//   Each chunk = one movie's full raw text from the PDF.
//
// PINECONE RECORD:
//   id:     "chunk-0001", "chunk-0002", ...
//   values: 3072-dim Gemini embedding vector
//   metadata:
//     text       – the raw chunk text (used for LLM context)
//     chunkIndex – position in the PDF
//     charCount  – length of the chunk
//
// NOTE: Pinecone index must have: dimensions=3072, metric=cosine
// =====================================================================

import fs from "fs";
import pdf from "pdf-parse";
import { embedText, pineconeIndex } from "./02_config.js";

// ── Step 1: Parse PDF into chunks ────────────────────────────────────

/**
 * Parse the PDF and split it into natural movie-block chunks.
 * The PDF uses "----------" (10+ dashes) as separators between movies.
 * Falls back to fixed-size word chunking if no separators are found.
 */
async function chunkPDF(pdfPath, { maxChunkWords = 300 } = {}) {
  console.log(`\n📄 Parsing PDF: ${pdfPath}`);
  const dataBuffer = fs.readFileSync(pdfPath);
  const pdfData = await pdf(dataBuffer);
  const rawText = pdfData.text;

  console.log(`   Pages: ${pdfData.numpages}, Characters: ${rawText.length.toLocaleString()}`);

  // Try natural movie-block splitting first (separator = 10+ dashes)
  const blocks = rawText
    .split(/-{10,}/)
    .map((b) => b.trim())
    .filter((b) => b.length > 50); // skip tiny fragments

  if (blocks.length > 10) {
    console.log(`   ✅ Split into ${blocks.length} natural movie blocks`);
    return blocks.map((text, i) => ({ text, chunkIndex: i }));
  }

  // Fallback: fixed-size word chunking
  console.log(`   ℹ️  No separators found — using fixed ${maxChunkWords}-word chunks`);
  const words = rawText.split(/\s+/);
  const chunks = [];
  for (let i = 0; i < words.length; i += maxChunkWords) {
    const text = words.slice(i, i + maxChunkWords).join(" ").trim();
    if (text.length > 50) {
      chunks.push({ text, chunkIndex: chunks.length });
    }
  }
  console.log(`   ✅ Created ${chunks.length} word-based chunks`);
  return chunks;
}

// ── Step 2: Embed chunks + store in Pinecone ─────────────────────────

/**
 * Build the Pinecone vector store from the PDF.
 *
 * @param {string} pdfPath - Path to the PDF file
 */
async function buildVectorStore(pdfPath) {
  // ── Get current Pinecone state ──
  const indexStats = await pineconeIndex.describeIndexStats();
  const currentCount = indexStats.totalRecordCount ?? 0;
  console.log(`\n📐 Building PDF vector store...`);
  console.log(`   📊 Pinecone index currently holds ${currentCount} vectors.`);

  // ── Parse PDF into chunks ──
  const chunks = await chunkPDF(pdfPath);
  console.log(`\n   Total chunks to embed: ${chunks.length}`);

  // ── Resume support ──
  if (currentCount >= chunks.length) {
    console.log(`   ⏭️  All ${chunks.length} chunks already in Pinecone — skipping.`);
    console.log(`\n✅ Vector store up to date! Total vectors: ${currentCount}`);
    return;
  }

  let startFrom = 0;
  if (currentCount > 0) {
    console.log(`   ⏭️  Resuming from chunk ${currentCount} (${currentCount} already indexed).`);
    startFrom = currentCount;
  }

  const remainingChunks = chunks.slice(startFrom);
  const batchSize = 20; // smaller batch — each chunk is embedded one-by-one
  let upsertedTotal = 0;

  for (let i = 0; i < remainingChunks.length; i += batchSize) {
    const batch = remainingChunks.slice(i, i + batchSize);
    const batchNum = Math.floor(i / batchSize) + 1;
    const totalBatches = Math.ceil(remainingChunks.length / batchSize);

    console.log(`\n   📦 Batch ${batchNum}/${totalBatches} — embedding ${batch.length} chunks...`);

    // Embed each chunk one at a time (Gemini embedding is single-text)
    const records = [];
    for (const chunk of batch) {
      try {
        const values = await embedText(chunk.text);
        if (!values || values.length === 0) {
          console.warn(`   ⚠️  Chunk ${chunk.chunkIndex}: empty vector — skipping`);
          continue;
        }
        records.push({
          id: `chunk-${String(chunk.chunkIndex).padStart(4, "0")}`,
          values: Array.from(values), // ensure plain JS Array
          metadata: {
            text: chunk.text.slice(0, 2000), // Pinecone metadata cap
            chunkIndex: chunk.chunkIndex,
            charCount: chunk.text.length,
          },
        });
      } catch (err) {
        console.warn(`   ⚠️  Chunk ${chunk.chunkIndex} embedding failed: ${err.message}`);
      }
      // Small delay between embed calls to respect rate limits
      await new Promise((r) => setTimeout(r, 150));
    }

    if (records.length === 0) {
      console.warn(`   ⚠️  Batch ${batchNum}: no valid records — skipping upsert`);
      continue;
    }

    // Upsert to Pinecone — MUST use { records: [...] } format (Pinecone v7 API)
    await pineconeIndex.upsert({ records });
    upsertedTotal += records.length;
    console.log(`   ✅ Upserted ${records.length} chunks (total so far: ${upsertedTotal})`);

    // Pause between batches
    if (i + batchSize < remainingChunks.length) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  const finalStats = await pineconeIndex.describeIndexStats();
  console.log(`\n✅ Vector store built! Total vectors: ${finalStats.totalRecordCount}`);
}

export { buildVectorStore, chunkPDF };
