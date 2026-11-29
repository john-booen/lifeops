const ipv4 = name => /^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/u.test(name) && name.split('.').every(part => Number(part) <= 255);
export function fictionalPrivateAddress(name) {
  if (!ipv4(name)) return false;
  const [a, b] = name.split('.').map(Number);
  return a === 10 || a === 172 && b >= 16 && b <= 31 || a === 192 && b === 168;
}
const reservedName = name => /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:test|invalid)$/u.test(name) && name.length <= 253;
/** This development endpoint never grants access to real data or a public domain. */
export function fictionalServiceOrigin(value) {
  let url;
  try { url = new URL(value); } catch { throw Error('全虚构服务地址无效'); }
  if (typeof value !== 'string' || url.origin !== value || url.pathname !== '/' || url.username || url.password || url.search || url.hash ||
      !['http:', 'https:'].includes(url.protocol) ||
      !(url.hostname === '127.0.0.1' || url.protocol === 'https:' && (fictionalPrivateAddress(url.hostname) || reservedName(url.hostname)))) {
    throw Error('只接受本机全虚构服务，或明确配置的私网/保留域名HTTPS实验入口');
  }
  return url;
}
export function fictionalListenHost(host) {
  if (host !== '127.0.0.1' && !fictionalPrivateAddress(host)) throw Error('虚构服务只接受回环地址或明确的私网IPv4地址');
  return host;
}
