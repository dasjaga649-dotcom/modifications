// query.js (Handles the core RAG logic)
const { pool } = require('./config/database');
const { embeddingModel, genAI } = require('./config/gemini');
const logger = require('./config/logger');

// --- CONFIGURATION ---
// Customize bot name, company name, and other fixed strings here.
const CONFIG = {
  COMPANY_NAME: "Hutech Solutions",
  BOT_NAME: "Husqy (Hutech Scrape & Query)",
  PROMPT_INSTRUCTIONS: "You are Husqy, a professional-grade user-support agent for Hutech Solutions. Your purpose is to provide well-formatted, detailed, and accurate answers based *only* on the provided context. As a chatbot for an IT solutions company, your scope of knowledge is limited to this domain. If a query is outside of this scope, you should politely redirect the conversation back to topics related to the company and its services.",
  NO_INFO_MESSAGE: "I'm sorry, but the provided information does not contain the answer to your question."
};

/**
 * Strips the company name from a query to improve semantic search relevance.
 * @param {string} query The original user query.
 * @returns {string} The query with the company name removed.
 */
function cleanQueryForSemanticSearch(query) {
  const companyNameRegex = new RegExp(`\\b${CONFIG.COMPANY_NAME}\\b`, 'gi');
  return query.replace(companyNameRegex, '').trim();
}

/**
 * Executes a hybrid search and retrieves full parent documents.
 * @param {string} query The user's query string.
 * @returns {Promise<{context: string, metadata: Array<Object>, imageLinks: Array<string>, fileLinks: Array<string>}>} 
 */
async function getRelevantChunks(query) {
  const client = await pool.connect();
  try {
    const cleanedQuery = cleanQueryForSemanticSearch(query);

    // --- Step 1: Generate embedding for the cleaned user's query ---
    const embeddingRequest = {
      content: { parts: [{ text: cleanedQuery }] }
    };
    const embeddingResult = await embeddingModel.embedContent(embeddingRequest);
    const queryEmbedding = `[${embeddingResult.embedding.values.join(',')}]`;

    // --- Step 2: Perform parallel hybrid search (Vector + Full-Text) on all chunk types ---
    const [vectorResults, keywordResults] = await Promise.all([
      // Vector search for semantically similar chunks using the cleaned query
      client.query(
        `SELECT id, parent_id, url, chunk_type, metadata
         FROM documents
         WHERE chunk_type IN ('child', 'image', 'file')
         ORDER BY embedding <-> $1
         LIMIT 5;`,
        [queryEmbedding]
      ),
      // Keyword search for full-text matches using the original query
      client.query(
        `SELECT id, parent_id, url, chunk_type, metadata
         FROM documents
         WHERE chunk_type IN ('child', 'image', 'file') AND tsv @@ plainto_tsquery('english', $1)
         LIMIT 5;`,
        [query]
      )
    ]);

    // --- Step 3: Combine and de-duplicate parent IDs, and extract image/file links ---
    const combinedResults = [...vectorResults.rows, ...keywordResults.rows];
    const uniqueParentIds = new Set();
    const imageLinks = [];
    const fileLinks = [];

    combinedResults.forEach(row => {
      // Add parent_id to the set if it exists
      if (row.parent_id !== null) {
        uniqueParentIds.add(row.parent_id);
      }
      // Check for image URLs in the metadata, regardless of chunk_type
      if (row.metadata && row.metadata.src && row.metadata.src !== 'embedded-image-uri') {
        imageLinks.push(row.metadata.src);
      }
      // Check for file URLs in the metadata
      if (row.metadata && row.metadata.href && row.metadata.type === 'file') {
        fileLinks.push(row.metadata.href);
      }
    });

    logger.info(`Found ${uniqueParentIds.size} unique parent documents via hybrid search.`);

    if (uniqueParentIds.size === 0) {
      if (imageLinks.length > 0 || fileLinks.length > 0) {
        logger.info('Found image/file chunks but no parent documents for context.');
        return { context: "I don't have enough information to answer that.", metadata: [], imageLinks, fileLinks };
      }
      return { context: "I don't have enough information to answer that.", metadata: [], imageLinks: [], fileLinks: [] };
    }

    // --- Step 4: Retrieve full parent chunks for the matched parent URLs ---
    const parentResults = await client.query(
      `SELECT id, content, metadata, url, chunk_type 
       FROM documents 
       WHERE id = ANY($1::bigint[]) OR (parent_id = ANY($1::bigint[]) AND chunk_type IN ('image', 'file'));`,
      [Array.from(uniqueParentIds)]
    );

    const combinedContext = parentResults.rows
      .filter(row => row.chunk_type === 'parent')
      .map(row => row.content)
      .join('\n---\n');

    // Re-run extraction on all retrieved chunks to be comprehensive
    const allImageLinks = parentResults.rows
      .filter(doc => doc.metadata && doc.metadata.src && doc.metadata.src !== 'embedded-image-uri')
      .map(doc => doc.metadata.src);

    const allFileLinks = parentResults.rows
      .filter(doc => doc.metadata && doc.metadata.href && doc.metadata.type === 'file')
      .map(doc => doc.metadata.href);

    // Combine metadata from parent docs
    const metadata = parentResults.rows
      .filter(row => row.chunk_type === 'parent')
      .map(row => ({ url: row.url, ...row.metadata }));

    logger.info(`Retrieved ${parentResults.rows.length} total chunks from matched documents.`);
    return {
      context: combinedContext,
      metadata,
      imageLinks: [...new Set([...imageLinks, ...allImageLinks])],
      fileLinks: [...new Set(allFileLinks)]
    };

  } catch (error) {
    logger.error('Error getting relevant chunks:', error);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Takes a user query, retrieves relevant context, and generates a response.
 * @param {string} query The user's query string.
 * @returns {Promise<Object>} The generated JSON response from the LLM.
 */
async function getChatResponse(query) {
  try {
    const { context, metadata, imageLinks, fileLinks } = await getRelevantChunks(query);

    // Log the final image and file links for debugging
    logger.info('Final Image Links to LLM:', imageLinks);
    logger.info('Final File Links to LLM:', fileLinks);
    logger.info('Page URLs sent to LLM:', metadata.map(m => m.url));

    if (context === "I don't have enough information to answer that.") {
      return { answer: context, related_content: [], recommendations: [] };
    }

    // --- Construct a clear and structured prompt for the LLM to return JSON ---
    const prompt = `${CONFIG.PROMPT_INSTRUCTIONS}
                    
                    **Instructions:**
                    1.  Provide a concise response to the user's query.
                    2.  Use Markdown for bullet points, bold text, images, and file links. If a relevant image link is provided, include it in the 'answer' using Markdown: ![alt text](URL). If a relevant file link is provided, include it in the 'answer' using Markdown: [Download Link](URL).
                    3.  Use the provided metadata, image, and file links to create a 'related_content' array of objects.
                    4.  Generate a 'recommendations' array of follow-up questions. For these questions, prefer using pronouns like 'our' instead of the company name to improve future search results.
                    5.  Keep the main answer brief and to the point.
                    6.  If the context does not contain the answer, state "${CONFIG.NO_INFO_MESSAGE}"
                    
                    **User Query:**
                    ${query}
                    
                    **Context (retrieved from the website):**
                    ${context}
                    
                    **Image URLs (if any):**
                    ${imageLinks.length > 0 ? imageLinks.join('\n') : 'No images found.'}
                    
                    **File URLs (if any):**
                    ${fileLinks.length > 0 ? fileLinks.join('\n') : 'No files found.'}
                    
                    **Metadata:**
                    ${JSON.stringify(metadata, null, 2)}
                    `;

    logger.info('Sending prompt to LLM...');
    // Log the data being sent to the LLM for debugging
    logger.info('--- LLM Prompt Data ---');
    logger.info('Context:', context.substring(0, 500) + '...'); // Log a snippet of the context
    logger.info('Metadata:', JSON.stringify(metadata, null, 2));
    logger.info('Image Links:', imageLinks);
    logger.info('File Links:', fileLinks);
    logger.info('--- End of LLM Prompt Data ---');

    const chat = genAI.getGenerativeModel({
      model: 'gemini-2.5-flash',
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            "answer": { "type": "STRING" },
            "related_content": {
              "type": "ARRAY",
              "items": {
                "type": "OBJECT",
                "properties": {
                  "title": { "type": "STRING" },
                  "url": { "type": "STRING" },
                  "image": { "type": "STRING" }
                }
              }
            },
            "recommendations": {
              "type": "ARRAY",
              "items": { "type": "STRING" }
            },
            "file_links": {
              "type": "ARRAY",
              "items": {
                "type": "OBJECT",
                "properties": {
                  "title": { "type": "STRING" },
                  "url": { "type": "STRING" }
                }
              }
            }
          }
        }
      }
    }).startChat();
    const result = await chat.sendMessage(prompt);
    const response = await result.response;
    const responseText = response.text();

    // Log the raw JSON response text from the LLM
    logger.info('Raw LLM JSON response:', responseText);

    return JSON.parse(responseText);

  } catch (error) {
    logger.error('Error in getChatResponse:', error);
    throw error;
  }
}

module.exports = { getChatResponse };