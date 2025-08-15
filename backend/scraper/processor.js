// processor.js (Updated to handle data-src for lazy loading)
const cheerio = require('cheerio');
const logger = require('../config/logger');

function processHtml(html, url) {
  try {
    const $ = cheerio.load(html);
    $('style, script').remove(); 
    const pageTitle = $('title').text();
    
    const documents = [];
    let position = 0;

    // --- Step 1: Create a large parent document for the entire page's context ---
    const parentContent = $('body').text().trim();
    if (parentContent.length > 200) {
      documents.push({
        type: 'parent',
        content: parentContent,
        metadata: {
          url: url,
          title: pageTitle,
          position: position++
        }
      });
    }

    // --- Step 2: Create smaller, more focused child documents for retrieval ---
    const textElements = $('p, h1, h2, h3, li, a.download-link');
    textElements.each((i, el) => {
      const text = $(el).text().trim();
      if (text.length > 50 && text.length < 500) {
        documents.push({
          type: 'child',
          content: text,
          metadata: {
            url: url,
            title: pageTitle,
            position: position++
          }
        });
      }
    });

    // --- Step 3: Extract images and their metadata (alt text) ---
    $('img').each((i, el) => {
      // Prioritize data-src for lazy-loaded images, otherwise use src
      const src = $(el).attr('data-src') || $(el).attr('src');
      const alt = $(el).attr('alt') || 'No alt text provided';
      
      if (src) {
        // Check for data URI (base64 encoded images)
        if (src.startsWith('data:')) {
            documents.push({
              type: 'child',
              content: `Embedded image: ${alt} | This image is a base64 encoded SVG.`,
              metadata: {
                url: url,
                title: pageTitle,
                type: 'image',
                src: 'embedded-image-uri', // Store a placeholder instead of the long string
                alt: alt,
                position: position++
              }
            });
        } else {
            // Resolve relative URLs to absolute URLs
            const absoluteSrc = new URL(src, url).href;
            documents.push({
              type: 'child',
              content: `Image: ${alt} | Source: ${absoluteSrc}`,
              metadata: {
                url: url,
                title: pageTitle,
                type: 'image',
                src: absoluteSrc,
                alt: alt,
                position: position++
              }
            });
        }
      }
    });

    // --- Step 4: Extract file links (PDF, DOCX, etc.) ---
    $('a').each((i, el) => {
      const href = $(el).attr('href');
      const text = $(el).text().trim();
      if (href && (href.endsWith('.pdf') || href.endsWith('.docx') || href.endsWith('.xlsx'))) {
        // Resolve relative URLs for files as well
        const absoluteHref = new URL(href, url).href;
        documents.push({
          type: 'child',
          content: `File link: ${text} | Source: ${absoluteHref}`,
          metadata: {
            url: url,
            title: pageTitle,
            type: 'file',
            href: absoluteHref,
            link_text: text,
            position: position++
          }
        });
      }
    });

    logger.info(`Successfully processed HTML for: ${url} and created ${documents.length} chunks.`);
    return documents;
  } catch (error) {
    logger.error(`Error processing HTML for ${url}:`, error);
    return null;
  }
}
module.exports = { processHtml };