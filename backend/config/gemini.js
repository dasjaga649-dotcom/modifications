// backend/config/gemini.js
const { GoogleGenerativeAI } = require('@google/generative-ai');
require('dotenv').config({ override: true });

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
const embeddingModel = genAI.getGenerativeModel({ model: 'text-embedding-004' });

module.exports = { genAI, embeddingModel };