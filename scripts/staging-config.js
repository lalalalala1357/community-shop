import { firebaseConfig as productionConfig } from '../js/firebase-config.js';
export const productionProject = productionConfig.projectId;
export function validateStaging(config) {
  if (config.environment !== 'staging' || !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(config.firebase?.projectId || '') || config.firebase.projectId === productionProject || config.firebase.projectId.startsWith('demo-')) throw new Error('A separate real staging project is required. Production/demo are forbidden.');
  for (const key of ['apiKey', 'authDomain', 'appId']) if (typeof config.firebase[key] !== 'string' || !config.firebase[key].trim()) throw new Error(`Missing public Firebase ${key}`);
  if (config.firebase.authDomain !== `${config.firebase.projectId}.firebaseapp.com` || config.firebase.apiKey === productionConfig.apiKey || config.firebase.appId === productionConfig.appId) throw new Error('Staging must not reuse production Auth/web application settings.');
  for (const key of ['region', 'firestoreLocation', 'appCheckSiteKey', 'adminUid']) if (typeof config[key] !== 'string' || !config[key].trim()) throw new Error(`Missing verified ${key}`);
  if (!/^[a-z]+-[a-z]+\d{1,2}$/.test(config.region)) throw new Error('Use a verified Functions region, not an arbitrary shell/environment value.');
  for (const key of ['customerOrigin', 'adminOrigin']) {
    const url = new URL(config[key]);
    if (url.protocol !== 'https:' || url.origin !== config[key]) throw new Error(`Use an HTTPS origin for ${key}`);
  }
  const base = new URL(config.customerBaseUrl);
  if (base.origin !== config.customerOrigin || !config.customerBaseUrl.endsWith('/') || base.search || base.hash) throw new Error('A staging customer directory base URL is required for safe sharing links.');
  if (base.href.startsWith('https://lalalalala1357.github.io/community-shop/') || config.adminOrigin === 'https://lalalalala1357.github.io') throw new Error('Use isolated staging site origins, not the current production publishing location.');
  return config;
}
