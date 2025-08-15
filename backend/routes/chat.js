// backend/routes/chat.js
const logger = require('../config/logger');
const express = require('express');
const { getChatResponse } = require('../services/rag');
const router = express.Router();

router.post('/', async (req, res) => {
  const { query } = req.body;
  if (!query) {
    return res.status(400).json({ error: 'Query is required.' });
  }

  try {
    const response = await getChatResponse(query);
    res.json({ response });
  } catch (error) {
    logger.error('Error in chat route:', error);
    res.status(500).json({ error: 'Failed to get a response from the chatbot.' });
  }
});

module.exports = router;