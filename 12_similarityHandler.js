// =====================================================================
// 12_similarityHandler.js — SIMILARITY: Pinecone → LLM → Top 10
// =====================================================================
//
// Flow:
//   1. Embed the movie TITLE (not the question) → find the actual movie
//   2. Pinecone → top 50 candidates (wide net)
//      Each result already has metadata: title, genres, themes, director, actors
//      NO Neo4j needed! Everything is in Pinecone metadata.
//   3. LLM → "Inception is Sci-Fi about Dreams. Here are 50 candidates.
//      Pick 10 most relevant and explain WHY."
//
// WHY 50 → 10?
//   Pinecone ranks by vector distance only (mathematical similarity).
//   LLM understands genre, theme, director style (intelligent similarity).
//   Wide net (50) → Smart filter (10) = best results.
//
// WHY no Neo4j here?
//   We already stored genres, themes, director, actors in Pinecone metadata
//   during indexing (6_vectorStore.js). No need to query Neo4j again.
//   Neo4j is for FACTUAL queries (who directed X, count of Y, etc.)
// =====================================================================

import { llm, embedText, pineconeIndex, extractText } from "./02_config.js";

/**
 * Extract the movie name from the user's query.
 *
 * User might say:
 *   "Movies similar to Inception"
 *   "Recommend me something like The Dark Knight"
 *   "I liked Interstellar, what else should I watch?"
 *
 * LLM extracts: "Inception", "The Dark Knight", "Interstellar"
 *
 * If no specific movie is mentioned (e.g. "Recommend a thriller"),
 * returns null → we embed the full question instead.
 */
async function extractMovieName(query) {
  const response = await llm.invoke([
    {
      role: "system",
      content: `Extract the movie title from the user's query.
If a specific movie is mentioned, return ONLY the movie title (nothing else).
If no specific movie is mentioned, return exactly: NONE`,
    },
    { role: "human", content: query },
  ]);

  return extractText(response.content) === "NONE" ? null : extractText(response.content);
}

/**
 * Handle similarity/recommendation queries.
 *
 * Two modes:
 *   A) "Movies like Inception" → embed Inception's title → find similar
 *   B) "Recommend a thriller"  → embed the question → find matching
 */
async function handleSimilarityQuery(query) {
  // Step 1: Figure out what to embed
  const movieName = await extractMovieName(query);

  let queryVector;
  let sourceMovie = null;

  if (movieName) {
    // Mode A: User mentioned a specific movie
    // Embed the TITLE so Pinecone finds movies similar to THAT movie
    console.log(`   🎬 Looking for movies similar to: "${movieName}"`);
    queryVector = await embedText(movieName);

    // Also fetch the source movie's metadata from Pinecone
    // So LLM knows what genres/themes to compare against
    const movieId = movieName.replace(/\s+/g, "-").toLowerCase();
    try {
      const fetchResult = await pineconeIndex.fetch([movieId]);
      if (fetchResult.records[movieId]) {
        sourceMovie = fetchResult.records[movieId].metadata;
      }
    } catch (e) {
      // Movie not found by ID — that's fine, we'll search by vector
    }

    // If fetch by ID didn't work, the vector search itself will find it
    // and we can use the top result's metadata
  } else {
    // Mode B: No specific movie — embed the full question
    console.log(`   🔍 Searching by description: "${query}"`);
    queryVector = await embedText(query);
  }

  // Step 2: Search Pinecone — get 50 candidates (wide net)
  console.log("   📐 Searching Pinecone (top 50)...");
  const searchResults = await pineconeIndex.query({
    vector: queryVector,
    topK: 50,
    includeMetadata: true,
  });

  if (!searchResults.matches || searchResults.matches.length === 0) {
    return "I couldn't find any similar movies.";
  }

  // Filter out the source movie itself (don't recommend "Inception" for "movies like Inception")
  let candidates = searchResults.matches;
  if (movieName) {
    candidates = candidates.filter(
      (m) => m.metadata.title.toLowerCase() !== movieName.toLowerCase(),
    );

    // If we didn't get source movie from fetch, use the closest match
    if (!sourceMovie) {
      const closestMatch = searchResults.matches.find(
        (m) => m.metadata.title.toLowerCase() === movieName.toLowerCase(),
      );
      if (closestMatch) sourceMovie = closestMatch.metadata;
    }
  }

  console.log(`   ✅ Got ${candidates.length} candidates`);

  // Step 3: Build candidate list from PDF chunk text
  // Each Pinecone result now contains the raw PDF chunk text
  const candidateList = candidates
    .map((m) => ({
      score: m.score?.toFixed(3),
      text: m.metadata?.text ?? "",
    }))
    .filter((c) => c.text.length > 0);

  // Step 4: LLM picks top 10 with intelligent reasoning
  console.log("   🤖 LLM selecting top 10...");

  let prompt;

  if (sourceMovie) {
    // Mode A: We know the source movie — compare against it
    prompt = `You are a movie recommendation expert.

The user wants movies similar to: "${movieName}"

Here are ${candidateList.length} relevant passages from our movie database:
${candidateList.map((c, i) => `[${i + 1}] ${c.text}`).join("\n\n")}

Based on these passages, pick the 10 BEST movies that are most similar to "${movieName}".
Rank them by:
1. Genre overlap (most important)
2. Theme similarity
3. Same director or actors (bonus)

For each pick, explain in 1-2 sentences WHY it matches.
Do NOT mention scores, vectors, databases, or technical terms.
Format as a numbered list.`;
  } else {
    // Mode B: No source movie — match against the question
    prompt = `You are a movie recommendation expert.

The user asked: "${query}"

Here are ${candidateList.length} relevant passages from our movie database:
${candidateList.map((c, i) => `[${i + 1}] ${c.text}`).join("\n\n")}

Based on these passages, pick the 10 BEST movies that match what the user is looking for.
For each pick, explain in 1-2 sentences WHY it fits.
Do NOT mention scores, vectors, databases, or technical terms.
Format as a numbered list.`;
  }

  const response = await llm.invoke([{ role: "human", content: prompt }]);
  return extractText(response.content);
}

export { handleSimilarityQuery };
