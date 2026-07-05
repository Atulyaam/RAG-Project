

async function runIndexing(pdfPath){
   console.log("Graph Indexing")
   const startTime = Date.now();
   try {
      // Step1: Extracting Entities using Gemini+pdf
      const entities = await extractAllEntities(pdfPath)

      // Step2 Build neojs Graph 
      await buildGraph(entities);

      // Step3: Building the Vector Store using Pinecode
      await buildVectorStore(entities)

      const elapsed = ((Date.now()-startTime)/1000)
   } catch (error) {
      
   }
   
}
const pdfPath = "./Data/movies.pdf"
if(!pdfPath){

}
runIndexing(pdfPath)
