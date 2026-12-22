// Artwork comes through here so the browser only ever talks to Lodestar. Covers were
// sometimes missing when a browser or extension blocked Deezer's image server directly.
// Only Deezer cover and artist images, by their hash, so this can't fetch anything else.
export async function artwork(kind: string, hash: string, size: string): Promise<Response> {
  const url = `https://cdn-images.dzcdn.net/images/${kind}/${hash}/${size}x${size}-000000-80-0-0.jpg`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) { if (response.status === 404) break; continue; }
      return new Response(response.body, { headers: {
        "Content-Type": response.headers.get("content-type") ?? "image/jpeg",
        "Cache-Control": "private, max-age=2592000, immutable",
      } });
    } catch { /* try once more */ }
  }
  return new Response(null, { status: 404 });
}
