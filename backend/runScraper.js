// backend/runScraper.js
const { scrapeAndStore } = require('./scraper/scraper');
const { setupDatabase } = require('./config/database');
const logger = require('./config/logger');

async function startScraping() {
  logger.info('Starting database setup...');
  await setupDatabase();
  logger.info('Database setup complete. Starting web scraping...');

  const startUrl = 'https://hutechsolutions.com'; // ⚠️ Change this to your target website's URL
  await scrapeAndStore(startUrl, 2); // Scrapes up to depth 2

  logger.info('Scraping process finished. You can now start the chat server.');
  process.exit(0);
}

//startScraping();