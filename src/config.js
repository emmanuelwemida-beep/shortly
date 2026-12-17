require('dotenv').config({ quiet: true });

module.exports = {
  port: Number(process.env.PORT) || 4300,
  mongoUri: process.env.MONGODB_URI,
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || 'http://localhost:4300').replace(/\/$/, ''),
  createLimitPerHour: Number(process.env.CREATE_LIMIT_PER_HOUR) || 30,
};
