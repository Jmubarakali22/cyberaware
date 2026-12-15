const { URL } = require('url');
const requestHandler = require('../server');

module.exports = (req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (urlObj.searchParams.has('__api_path')) {
    const apiPath = urlObj.searchParams.get('__api_path').replace(/^\/+/, '');
    urlObj.searchParams.delete('__api_path');
    const qs = urlObj.searchParams.toString();
    req.url = `/api/${apiPath}${qs ? `?${qs}` : ''}`;
  } else if (!urlObj.pathname.startsWith('/api/')) {
    const cleanPath = urlObj.pathname.replace(/^\/+/, '');
    const qs = urlObj.search;
    req.url = `/api/${cleanPath}${qs}`;
  }
  return requestHandler(req, res);
};
