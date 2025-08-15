// backend/services/embeddings.js
const { genAI } = require('../config/gemini');
const logger = require('../config/logger');

const embeddingModel = genAI.getGenerativeModel({
  model: 'text-embedding-004'
});

// A robust chunking function that handles non-string input
function chunkText(text, chunkSize = 1000) {
  if (typeof text !== 'string' || text.length === 0) {
    return []; // Return an empty array for invalid input
  }
  const chunks = [];
  for (let i = 0; i < text.length; i += chunkSize) {
    chunks.push(text.substring(i, i + chunkSize));
  }
  return chunks;
}

async function getEmbeddings(textChunks) {
  try {
    const validChunks = textChunks.filter(chunk => typeof chunk === 'string' && chunk.length > 0);
    if (validChunks.length === 0) {
        logger.warn('No valid text chunks provided for embedding.');
        return [];
    }

    const embeddingRequests = validChunks.map(chunk => ({
      content: { parts: [{ text: chunk }] }
    }));

    const result = await embeddingModel.batchEmbedContents({ requests: embeddingRequests });
    return result.embeddings.map(e => e.values);
  } catch (error) {
    logger.error('Error generating embeddings:', error);
    // Return an empty array on error to prevent the scraper from crashing
    return [];
  }
}

module.exports = { getEmbeddings };