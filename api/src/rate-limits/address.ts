import { isIPv6 } from 'net';

/** Names a network address for counting. An IPv6 customer usually holds a whole /64, so it counts as one. */
export function addressKey(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').split('%')[0];
  if (!isIPv6(plain)) {
    return `address:${plain}`;
  }
  const [head, tail] = plain.split('::');
  const start = head ? head.split(':') : [];
  const end = tail ? tail.split(':') : [];
  const gap = plain.includes('::') ? 8 - start.length - end.length : 0;
  const groups = [...start, ...Array<string>(gap).fill('0'), ...end];
  return `address:${groups
    .slice(0, 4)
    .map((group) => parseInt(group, 16).toString(16))
    .join(':')}`;
}
