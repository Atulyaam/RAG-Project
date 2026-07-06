import fs from "fs";
import pdf from "pdf-parse"

async function parsePDF(pdfPath){
   // read pdf binnary buffer. pdf are binnry not text
   const dataBuffer = fs.readFileSync(pdfPath);

   // extract text from all pages
   const pdfData = await pdf(dataBuffer);
   const rawText =pdfData.text;

   console.log(`PDF parsed: ${pdfData.numpages} pages , ${rawText.length}` );

   // split by seperator(10+ dashes in a row)
   // each movie is seperated by : -------------
   const movieBlock = rawText
   .split(/-{10,}/)
   .map((block)=>block
   .trim())
   .filter((block)=>block.length>0 && block.includes("Movie Title"));


   console.log(` Found ${movieBlock.length} movie blocks`);
   return movieBlock;

}
export {parsePDF};