import fs from "fs";
import { genai } from "./02_config.js";
import { createPartFromUri } from "@google/genai";

const EXTRACTION_PROMPT = `You are a precise entity extractor for a movie knowledge graph.

From the attached PDF, extract movies {START} through {END} (by their order in the document).

For EACH movie, output this EXACT JSON structure:
{
  "movie": {"title": "string", "year": number},
  "director": {"name": "string"},
  "actors": ["string"],
  "genres": ["string"],
  "themes": ["string"],
  "awards": ["string"]
}

Rules:
- If awards say "None", return awards as empty array []
- Keep exact names as written in the PDF
- Year must be a number, not string
- Return a JSON ARRAY of objects: [{...}, {...}, ...]
- Return ONLY valid JSON. No markdown, no backticks, no explanation.`;

// ── helpers ──────────────────────────────────────────────────────────────────

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Parse the retryDelay from a 429 error body (e.g. "53s" → 53000 ms).
 * Falls back to `fallbackMs` if not found.
 */
function parseRetryDelay(err, fallbackMs = 65_000) {
  try {
    const body = typeof err.message === "string" ? JSON.parse(err.message) : err;
    const details = body?.error?.details ?? [];
    for (const d of details) {
      if (d["@type"]?.includes("RetryInfo") && d.retryDelay) {
        const seconds = parseInt(d.retryDelay, 10);
        if (!isNaN(seconds)) return (seconds + 5) * 1000; // +5s buffer
      }
    }
  } catch (_) {}
  return fallbackMs;
}

// ── core functions ────────────────────────────────────────────────────────────

/**
 * Upload PDF to Gemini Files API.
 * File stays on Google servers for 48 hours.
 */
async function uploadPDF(pdfPath) {
  console.log(`📤 Uploading PDF: ${pdfPath}`);
  const fileBuffer = fs.readFileSync(pdfPath);
  const blob = new Blob([fileBuffer], { type: "application/pdf" });

  const uploadedFile = await genai.files.upload({
    file: blob,
    config: { mimeType: "application/pdf" },
  });

  console.log(`✅ PDF uploaded: ${uploadedFile.name}`);
  return uploadedFile;
}

/**
 * Extract entities for movies START..END from the already-uploaded file.
 * Retries automatically on 429 rate-limit errors.
 */
async function extractBatch(uploadedFile, start, end, maxRetries = 3) {
  const prompt = EXTRACTION_PROMPT
    .replace("{START}", start)
    .replace("{END}", end);

  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      const response = await genai.models.generateContent({
        model: "gemini-2.5-flash",            // separate quota pool; 500 req/day free, 10 RPM
        contents: [
          createPartFromUri(uploadedFile.uri, uploadedFile.mimeType),
          { text: prompt },
        ],
      });

      const raw = response.text.trim();
      // Strip markdown fences if present
      const json = raw
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```\s*$/, "")
        .trim();

      // Primary attempt: strict JSON parse
      try {
        return JSON.parse(json);
      } catch (parseErr) {
        // Fallback: Gemini returned a truncated response (e.g. too many tokens).
        // Try to salvage a partial JSON array by finding the last complete object.
        const lastClose = json.lastIndexOf("},");
        if (lastClose !== -1) {
          const partial = json.slice(0, lastClose + 1) + "]";
          try {
            const salvaged = JSON.parse(partial);
            console.warn(
              `  ⚠️  Batch ${start}–${end}: response was truncated. Salvaged ${salvaged.length} entities.`
            );
            return salvaged;
          } catch (_) {
            // salvage attempt also failed — fall through to throw
          }
        }
        // Re-throw original parse error with context
        throw new Error(
          `JSON parse failed for batch ${start}–${end}: ${parseErr.message}\n` +
          `Raw response (first 300 chars): ${json.slice(0, 300)}`
        );
      }
    } catch (err) {
      const is429 = err.message?.includes("429") || err.status === 429;
      const isFetch = err.message?.includes("fetch failed") || err.cause?.code === "UND_ERR_CONNECT_TIMEOUT";
      if ((is429 || isFetch) && attempt < maxRetries) {
        const waitMs = is429 ? parseRetryDelay(err) : 10_000;
        console.warn(
          `  ⏳ ${is429 ? "Rate-limited" : "Network error"} on batch ${start}–${end}. Waiting ${(waitMs / 1000).toFixed(0)}s (attempt ${attempt}/${maxRetries})…`
        );
        await sleep(waitMs);
      } else {
        throw err; // non-429 or out of retries → propagate
      }
    }
  }
}

/**
 * Full pipeline: upload PDF once, then extract all movies.
 *
 * Strategy (matches original design):
 *   - Split all batches into GROUPS of `parallelSize` (default 5)
 *   - Within each group: fire all requests in PARALLEL (Promise.allSettled)
 *   - Between groups: wait `groupDelayMs` ms to respect per-minute quota
 */
async function extractAllEntities(
  pdfPath,
  { batchSize = 50, totalMovies = 1000, parallelSize = 1, groupDelayMs = 15_000 } = {}
) {
  const uploadedFile = await uploadPDF(pdfPath);

  // Build the list of all [start, end] ranges
  const ranges = [];
  for (let start = 1; start <= totalMovies; start += batchSize) {
    ranges.push([start, Math.min(start + batchSize - 1, totalMovies)]);
  }

  const allEntities = [];

  // Process in groups of `parallelSize`
  for (let g = 0; g < ranges.length; g += parallelSize) {
    const group = ranges.slice(g, g + parallelSize);
    const groupNum = Math.floor(g / parallelSize) + 1;
    const totalGroups = Math.ceil(ranges.length / parallelSize);

    console.log(
      `\n🚀 Group ${groupNum}/${totalGroups} — running ${group.length} batches in parallel…`
    );

    // Fire all batches in this group simultaneously
    const results = await Promise.allSettled(
      group.map(([start, end]) => extractBatch(uploadedFile, start, end))
    );

    // Collect results
    results.forEach((result, i) => {
      const [start, end] = group[i];
      if (result.status === "fulfilled") {
        allEntities.push(...result.value);
        console.log(`  ✅ Batch ${start}–${end}: ${result.value.length} entities`);
      } else {
        console.error(`  ❌ Batch ${start}–${end} failed: ${result.reason?.message}`);
      }
    });

    console.log(`  📊 Running total: ${allEntities.length} entities`);

    // Wait between groups (skip after last group)
    if (g + parallelSize < ranges.length) {
      console.log(`  ⏳ Cooling down ${groupDelayMs / 1000}s before next group…`);
      await sleep(groupDelayMs);
    }
  }

  console.log(`\n📦 Extraction complete. Total entities: ${allEntities.length}`);
  return allEntities;
}

export { uploadPDF, extractBatch, extractAllEntities };
