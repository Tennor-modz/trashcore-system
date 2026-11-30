'use strict';

function parseOwnerNumbers(value = '') {
  return [...new Set(String(value)
    .split(',')
    .map((number) => number.replace(/\D/g, ''))
    .filter(Boolean))];
}

module.exports = {
  BOT_NAME: 'Apex MD',
  VERSION: '6.0.0',
  PREFIX: process.env.PREFIX || '.',
  OWNER: parseOwnerNumbers(process.env.OWNER_NUMBERS),
  PACK_NAME: 'Apex MD',
  AUTHOR: 'Apex MD',
  SESSION_ID: process.env.SESSION_ID || '',
  PLUGIN_SOURCE_URL: process.env.PLUGIN_SOURCE_URL || 'https://plugin-manager.drexapp.space',
  PLUGIN_API_KEY: process.env.PLUGIN_API_KEY || '',
};
