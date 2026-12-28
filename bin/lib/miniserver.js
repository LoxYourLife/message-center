const axios = require('axios');
const https = require('https');

const TIMEOUT = 10000;

// The certificate of a Miniserver does not match its local address. LoxBerry does not verify it either.
const httpsAgent = new https.Agent({ rejectUnauthorized: false });

const isEnabled = (value) => ['1', 'true', 'on', 'yes', 'enabled'].includes(String(value).toLowerCase());

const getBaseUrl = (miniserver) => {
  const useHttps = isEnabled(miniserver.Preferhttps);
  const port = useHttps ? miniserver.Porthttps || 443 : miniserver.Port || 80;

  return `${useHttps ? 'https' : 'http'}://${miniserver.Ipaddress}:${port}`;
};

const get = async (miniserver, path) =>
  axios.get(`${getBaseUrl(miniserver)}${path}`, {
    timeout: TIMEOUT,
    withCredentials: true,
    httpsAgent,
    auth: {
      username: miniserver.Admin_raw,
      password: miniserver.Pass_raw
    }
  });

module.exports = { get };
