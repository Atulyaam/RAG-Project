import dotenv from "dotenv"
import neo4j from "neo4j-driver"
import {Pinecone} from "@pinecone-database/pinecone";
import {ChatGoogleGenerativeAI} from "@langchain/google-genai";
import {GoogleGenAI} from "@google/genai";



dotenv.config();

// NEO4J Configuration

const driver = Neo4jError.driver(
   process.env.NEO4J_URI,
   neo4j.auth.basic(process.env.NEO4J_USERNAME, process.env.NEO4J_PASSWORD)
)

// Pinecone

const pinecone = new Pinecone({apiKey:process.env.PINECONE_API_KEY});
const pinecodeIndex = pinecone.index(process.env.PINECONE_INDEX_NAME)

// Gemini via langchain 

const llm = new ChatGoogleGenerativeAI({
  model: "gemini-2.5-flash",
  apiKey: process.env.GEMINI_KEY,
  temperature:0,
});


// google genai SDK
const genai = new GoogleGenAI({
   apiKey:process.env.GEMINI_KEY
})


// gemini embeding 
// emved one text and retunr  3072-dim vector
async function embedText(text){
  const response = await genai.models.embedContent({
    model: "gemini-embedding-001",
    contents: text,
  });
  // response.embeddings is an ARRAY (even for single text)
  // Each element has .values (the actual vector)
  return response.embeddings[0].values;
}

// Embed MULTIPLE texts → returns array of 3072-dim vectors
async function embedTexts(texts){
   const response = await genai.models.embedContent({
      model:"gemini-embedding-001",
      contents:texts,
   });
   return response.embeddings.map((e)=>e.values);
}


// close all connections when done 
async function closeConnection(){
   await driver.close();
   console.log("All connection Closed");
   
}

export {driver, pinecone, pinecodeIndex, llm, genai,embedText, embedTexts, closeConnection};
