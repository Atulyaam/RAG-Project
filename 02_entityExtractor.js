async function extractAllEntities(pdfPath,totalMovies = 1000, batchSize=50){
   const fileInfo = await uploadPDF(pdfPath);
   const allBatches = [];
   const totalBatches = Math.ceil(totalMovies/batchSize);


   // Build batch list
   for(let i=0;i<totalBatches;i++){
      allBatches.push({
         start:i*batchSize-1,
         end: Math.min((i+1)*batchSize,totalBatches)
      });
   }


   // Pass1: Run 5 batches in Parelleel
   const CONCURRENCY =5;
   const result = [];
   const faildBatches = [];

   console.log(`\n Pass 1: Extracting ${totalBatches} batches (${CONCURRENCY})`)

}