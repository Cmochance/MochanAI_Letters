import { lookup } from "node:dns/promises";

export type UrlValidationResult =
  | { valid: true; url: URL }
  | { valid: false; reason: string };

export type BaseUrlValidationResult =
  | { valid: true; url: URL; normalizedUrl: string }
  | { valid: false; reason: string };

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "local",
  "internal",
  "localdomain",
  "metadata",
  "metadata.goog",
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".localdomain",
];

function parseIpv4(host: string): number | null {
  const parts = host.split(".");
  if (parts.length !== 4) return null;

  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const num = Number(part);
    if (num < 0 || num > 255) return null;
    value = (value << 8) | num;
  }

  return value >>> 0;
}

function isBlockedIpv4(ip: number): boolean {
  const a = (ip >>> 24) & 0xff;
  const b = (ip >>> 16) & 0xff;
  const c = (ip >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 (unspecified / "this network")
  if (a === 10) return true; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved & broadcast

  return false;
}

function parseIpv6(rawHost: string): number[] | null {
  let host = rawHost;
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  if (!host || !host.includes(":") || host.includes("%")) {
    return null;
  }

  // Handle dotted-quad embedded IPv4 suffix (e.g. ::ffff:127.0.0.1)
  const lastColon = host.lastIndexOf(":");
  const tail = host.slice(lastColon + 1);
  if (tail.includes(".")) {
    const ipv4 = parseIpv4(tail);
    if (ipv4 === null) return null;
    const hi = ((ipv4 >>> 16) & 0xffff).toString(16);
    const lo = (ipv4 & 0xffff).toString(16);
    host = `${host.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const doubleColonParts = host.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (part === "") return [];
    const segments = part.split(":");
    const nums: number[] = [];
    for (const seg of segments) {
      if (!/^[0-9a-f]{1,4}$/i.test(seg)) return null;
      nums.push(parseInt(seg, 16));
    }
    return nums;
  };

  if (doubleColonParts.length === 2) {
    const left = parseGroups(doubleColonParts[0]);
    const right = parseGroups(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    return [...left, ...new Array<number>(missing).fill(0), ...right];
  }

  const groups = parseGroups(host);
  if (!groups || groups.length !== 8) return null;
  return groups;
}

function isBlockedIpv6(g: number[]): boolean {
  const zeroPrefix5 =
    g[0] === 0 && g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0;

  // ::/96 covers :: (unspecified), ::1 (loopback), and deprecated IPv4-compatible addresses
  if (zeroPrefix5 && g[5] === 0) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6, e.g. ::ffff:127.0.0.1 / ::ffff:7f00:1)
  if (zeroPrefix5 && g[5] === 0xffff) {
    const embeddedIpv4 = ((g[6] << 16) | g[7]) >>> 0;
    return isBlockedIpv4(embeddedIpv4);
  }

  // ::ffff:0:0:0/96 (IPv4-translated IPv6)
  if (
    g[0] === 0 &&
    g[1] === 0 &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0xffff &&
    g[5] === 0
  ) {
    const embeddedIpv4 = ((g[6] << 16) | g[7]) >>> 0;
    return isBlockedIpv4(embeddedIpv4);
  }

  // 64:ff9b::/96 (NAT64 well-known prefix)
  if (
    g[0] === 0x0064 &&
    g[1] === 0xff9b &&
    g[2] === 0 &&
    g[3] === 0 &&
    g[4] === 0 &&
    g[5] === 0
  ) {
    const embeddedIpv4 = ((g[6] << 16) | g[7]) >>> 0;
    return isBlockedIpv4(embeddedIpv4);
  }

  // 64:ff9b:1::/48 (NAT64 local-use)
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;

  // 100::/64 (discard-only)
  if (g[0] === 0x0100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true;

  // 2001:db8::/32 (documentation)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true;

  // 2002::/16 (6to4 embedding IPv4 in g[1..2])
  if (g[0] === 0x2002) {
    const embeddedIpv4 = ((g[1] << 16) | g[2]) >>> 0;
    return isBlockedIpv4(embeddedIpv4);
  }

  // fc00::/7 (Unique Local Address)
  if ((g[0] & 0xfe00) === 0xfc00) return true;

  // fe80::/10 (Link-Local)
  if ((g[0] & 0xffc0) === 0xfe80) return true;

  // fec0::/10 (Deprecated Site-Local)
  if ((g[0] & 0xffc0) === 0xfec0) return true;

  // ff00::/8 (Multicast)
  if ((g[0] & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Validate that a URL uses HTTPS and targets a public host (blocks loopback,
 * RFC 1918 private networks, link-local/metadata, IPv4-mapped IPv6, and local domains).
 */
export function validatePublicHttpsUrl(rawUrl: string): UrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, reason: "URL cannot be empty" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: "Malformed URL" };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "Only https: URLs are allowed" };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: "URL credentials are not allowed" };
  }

  const rawHostname = parsed.hostname.toLowerCase();
  if (!rawHostname) {
    return { valid: false, reason: "Missing URL hostname" };
  }

  // IPv6 literal host
  if (rawHostname.startsWith("[") || rawHostname.includes(":")) {
    const groups = parseIpv6(rawHostname);
    if (!groups) {
      return { valid: false, reason: "Invalid IPv6 host" };
    }
    if (isBlockedIpv6(groups)) {
      return {
        valid: false,
        reason: "Private, loopback, or reserved IPv6 host is not allowed",
      };
    }
    return { valid: true, url: parsed };
  }

  const normalizedHost = rawHostname.replace(/\.+$/, "");
  if (!normalizedHost) {
    return { valid: false, reason: "Invalid URL hostname" };
  }

  // IPv4 literal host (WHATWG URL normalizes decimal/octal/hex/short IPv4 forms)
  const ipv4 = parseIpv4(normalizedHost);
  if (ipv4 !== null) {
    if (isBlockedIpv4(ipv4)) {
      return {
        valid: false,
        reason: "Private, loopback, or reserved IPv4 host is not allowed",
      };
    }
    return { valid: true, url: parsed };
  }

  // Block local/internal DNS hostnames and single-label internal service names
  if (
    BLOCKED_HOSTNAMES.has(normalizedHost) ||
    BLOCKED_HOSTNAME_SUFFIXES.some((suffix) =>
      normalizedHost.endsWith(suffix)
    ) ||
    !normalizedHost.includes(".")
  ) {
    return {
      valid: false,
      reason: "Local or internal hostnames are not allowed",
    };
  }

  // Reject obfuscated numeric/hex TLD forms (public TLDs are never numeric)
  const labels = normalizedHost.split(".");
  const tld = labels[labels.length - 1];
  if (!tld || /^(\d+|0x[0-9a-f]+)$/i.test(tld)) {
    return {
      valid: false,
      reason: "Invalid public hostname",
    };
  }

  return { valid: true, url: parsed };
}

export function isSafePublicHttpsUrl(rawUrl: string): boolean {
  return validatePublicHttpsUrl(rawUrl).valid;
}

function isBlockedIpAddress(address: string, family?: number): boolean {
  if (family === 6 || address.includes(":")) {
    const groups = parseIpv6(address);
    return !groups || isBlockedIpv6(groups);
  }
  const ipv4 = parseIpv4(address);
  return ipv4 === null || isBlockedIpv4(ipv4);
}

/**
 * Validate a public HTTPS base URL (no query string or hash fragment) and strip trailing slashes.
 */
export function validatePublicHttpsBaseUrl(rawUrl: string): BaseUrlValidationResult {
  const trimmed = rawUrl.trim();
  const result = validatePublicHttpsUrl(trimmed);
  if (!result.valid) {
    return result;
  }

  if (
    result.url.search ||
    result.url.hash ||
    trimmed.includes("?") ||
    trimmed.includes("#")
  ) {
    return {
      valid: false,
      reason: "URL must not contain query parameters or hash fragments",
    };
  }

  return {
    valid: true,
    url: result.url,
    normalizedUrl: result.url.href.replace(/\/+$/, ""),
  };
}

/**
 * Validate a public HTTPS URL and resolve its hostname via DNS to ensure none
 * of the resolved IPv4/IPv6 addresses fall into private, loopback, or reserved ranges.
 */
export async function validatePublicHttpsUrlWithDns(
  rawUrl: string
): Promise<UrlValidationResult> {
  const staticCheck = validatePublicHttpsUrl(rawUrl);
  if (!staticCheck.valid) {
    return staticCheck;
  }

  const rawHostname = staticCheck.url.hostname.toLowerCase();
  // IPv6 or IPv4 literal hostnames were already checked by validatePublicHttpsUrl
  if (rawHostname.startsWith("[") || rawHostname.includes(":")) {
    return staticCheck;
  }

  const normalizedHost = rawHostname.replace(/\.+$/, "");
  if (parseIpv4(normalizedHost) !== null) {
    return staticCheck;
  }

  let records: Array<{ address: string; family: number }>;
  try {
    records = await lookup(normalizedHost, { all: true });
  } catch {
    return { valid: false, reason: "Failed to resolve URL hostname" };
  }

  if (!records || records.length === 0) {
    return {
      valid: false,
      reason: "Hostname did not resolve to any IP address",
    };
  }

  for (const record of records) {
    if (isBlockedIpAddress(record.address, record.family)) {
      return {
        valid: false,
        reason: "Hostname resolves to a private, loopback, or reserved IP address",
      };
    }
  }

  return staticCheck;
}

/**
 * Validate a user-supplied base URL (static + no search/hash + DNS) and return
 * its normalized URL string without trailing slashes.
 */
export async function assertSafePublicHttpsBaseUrl(
  rawUrl: string,
  label: string = "base URL"
): Promise<string> {
  const baseCheck = validatePublicHttpsBaseUrl(rawUrl);
  if (!baseCheck.valid) {
    throw new Error(`Invalid ${label}: ${baseCheck.reason}`);
  }

  const dnsCheck = await validatePublicHttpsUrlWithDns(baseCheck.normalizedUrl);
  if (!dnsCheck.valid) {
    throw new Error(`Invalid ${label}: ${dnsCheck.reason}`);
  }

  return baseCheck.normalizedUrl;
}

/**
 * Perform an outbound fetch only after static + DNS SSRF validation and with
 * redirect following disabled.
 */
export async function safeFetchPublicHttps(
  input: string | URL | Request,
  init?: RequestInit
): Promise<Response> {
  const urlString =
    typeof input === "string"
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

  const check = await validatePublicHttpsUrlWithDns(urlString);
  if (!check.valid) {
    throw new Error(`Blocked outbound request URL: ${check.reason}`);
  }

  return fetch(input, {
    ...init,
    redirect: "error",
  });
}
