// index.js (Main server file to run the application)
const express = require('express');
const cors = require('cors');
const { getChatResponse } = require('./query');
const logger = require('./config/logger');

const app = express();
const port = 3001;

app.use(cors());
app.use(express.json());

app.post('/query', async (req, res) => {
  const { query } = req.body;
  if (!query) {
    return res.status(400).json({ error: 'Query is required' });
  }

  logger.info(`Received query: "${query}"`);

  try {
    const response = await getChatResponse(query);
    res.json({ response });
  } catch (error) {
    logger.error('Error processing query:', error);
    res.status(500).json({ error: 'An internal server error occurred.' });
  }
});

app.listen(port, () => {
  logger.info(`Chatbot API server listening at http://localhost:${port}`);
  console.log(`Chatbot API server listening at http://localhost:${port}`);
});

