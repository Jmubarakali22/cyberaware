const { URL } = require('url');
const requestHandler = require('../server');

module.exports = (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if ((urlObj.pathname === '/api/index.js' || urlObj.pathname === '/api/index') && urlObj.searchParams.has('__api_path')) {
    const apiPath = urlObj.searchParams.get('__api_path').replace(/^\/+/, '');
    urlObj.searchParams.delete('__api_path');
    const qs = urlObj.searchParams.toString();
    req.url = `/api/${apiPath}${qs ? `?${qs}` : ''}`;
  }
  return requestHandler(req, res);
};
