// scraper.js (Consolidated and updated logic for duplicate detection)
const puppeteer = require('puppeteer');
const { processHtml } = require('./processor');
const { getEmbeddings } = require('../services/embeddings');
const { pool } = require('../config/database');
const logger = require('../config/logger');

const visitedUrls = new Set();
const BROWSER_DELAY = 1000;

async function scrapeAndStore(startUrl, maxDepth = 2) {
  const browser = await puppeteer.launch();
  const page = await browser.newPage();
  const baseUrl = new URL(startUrl).origin;

  async function recursiveCrawl(url, currentDepth) {
    if (visitedUrls.has(url) || currentDepth > maxDepth || !url.startsWith(baseUrl)) {
      return;
    }
    
    logger.info(`Starting scrape of: ${url} at depth ${currentDepth}`);
    visitedUrls.add(url);
    
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await new Promise(resolve => setTimeout(resolve, BROWSER_DELAY));

      const html = await page.content();
      const documents = processHtml(html, url);

      if (documents && documents.length > 0) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');

          let parentId = null;
          
          // Step 1: Handle parent document
          const parentDoc = documents.find(doc => doc.type === 'parent');
          if (parentDoc) {
            const embedding = await getEmbeddings([parentDoc.content]);
            if (embedding.length > 0) {
              const embeddingString = `[${embedding[0].join(',')}]`;
              const existingDoc = await client.query(
                `SELECT id FROM documents WHERE content = $1;`,
                [parentDoc.content]
              );
              
              if (existingDoc.rows.length === 0) {
                const result = await client.query(
                  `INSERT INTO documents (url, content, embedding, metadata, tsv, chunk_type)
                   VALUES ($1, $2, $3, $4, to_tsvector('english', $2), $5)
                   RETURNING id;`,
                  [parentDoc.metadata.url, parentDoc.content, embeddingString, parentDoc.metadata, parentDoc.type]
                );
                parentId = result.rows[0].id;
                logger.info(`Stored new parent chunk with ID: ${parentId} for URL: ${parentDoc.metadata.url}`);
              } else {
                parentId = existingDoc.rows[0].id;
                logger.info(`Skipping duplicate parent chunk. Found existing ID: ${parentId}`);
              }
            } else {
              logger.warn(`Skipping parent chunk for URL: ${parentDoc.metadata.url} due to failed embedding generation.`);
            }
          }
          
          // Step 2: Handle child documents
          for (const doc of documents.filter(d => d.type === 'child')) {
            if (typeof doc.content === 'string' && doc.content.length > 0) {
              const embedding = await getEmbeddings([doc.content]);
              if (embedding.length > 0) {
                const embeddingString = `[${embedding[0].join(',')}]`;
                const existingDoc = await client.query(
                    `SELECT id FROM documents WHERE content = $1;`,
                    [doc.content]
                  );

                if (existingDoc.rows.length === 0) {
                  const result = await client.query(
                    `INSERT INTO documents (url, content, embedding, metadata, tsv, chunk_type, parent_id)
                     VALUES ($1, $2, $3, $4, to_tsvector('english', $2), $5, $6)
                     RETURNING id;`,
                    [doc.metadata.url, doc.content, embeddingString, doc.metadata, doc.type, parentId]
                  );
                  logger.info(`Stored new child chunk with ID: ${result.rows[0].id} linked to parent: ${parentId}`);
                } else {
                  logger.info(`Skipping duplicate child chunk. Found existing ID: ${existingDoc.rows[0].id}`);
                }
              } else {
                logger.warn(`Skipping child chunk for URL: ${doc.metadata.url} due to failed embedding generation.`);
              }
            }
          }
          await client.query('COMMIT');
        } catch (error) {
          await client.query('ROLLBACK');
          logger.error(`Failed to scrape and store ${url}:`, error);
        } finally {
          client.release();
        }
      }
      
      const links = await page.evaluate(() => {
        const anchors = Array.from(document.querySelectorAll('a'));
        return anchors.map(link => link.href).filter(href => href.startsWith(document.location.origin));
      });

      for (const link of links) {
        await recursiveCrawl(link, currentDepth + 1);
      }
    } catch (error) {
      logger.error(`Failed to scrape and store ${url}:`, error);
    }
  }

  await recursiveCrawl(startUrl, 0);
  await browser.close();
  logger.info('Scraping and storage process completed.');
  logger.info(`Scraped and stored content from a total of ${visitedUrls.size} pages.`);
}

module.exports = { scrapeAndStore };