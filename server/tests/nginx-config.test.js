// The client container's nginx config: a regression guard for rules that broke production once.
const fs = require('fs');
const path = require('path');

const conf = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'nginx.conf'), 'utf8');

describe('client nginx.conf', () => {
  test('no proxied /api location ends with a slash: nginx would 301-redirect the same path without it (Our Group showed "Something went wrong")', () => {
    const proxied = [...conf.matchAll(/location\s+(?:[~^=*]+\s+)?(\/api[^\s{]*)\s*\{([^}]*)\}/g)].filter((m) => /proxy_pass/.test(m[2])).map((m) => m[1]);
    expect(proxied).toContain('/api/'); // the general API rule keeps its slash (every API path has one after it)
    const withSlash = proxied.filter((p) => p.endsWith('/') && p !== '/api/');
    expect(withSlash).toEqual([]);
    expect(proxied).toContain('/api/v1/our-group');
  });
});
