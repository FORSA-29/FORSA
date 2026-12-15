/**
 * Normalisation des URL de médias renvoyées par les APIs (MS2, MS4, …).
 *
 * MS2 stocke par défaut des URL absolues `http://localhost:3002/media/...`.
 * Depuis un téléphone connecté en Wi-Fi (`http://192.168.x.x:5173`),
 * `localhost` désigne le téléphone lui-même : la photo ne charge jamais et
 * l'on voit une image cassée. Le front est servi avec `/media` routé vers MS2
 * (proxy Vite en développement, Traefik en production) : on réécrit donc les
 * URL `/media/...` en chemin relatif à l'origine courante, quel que soit
 * l'hôte (PC, IP du réseau local, domaine de production).
 *
 * Les autres URL absolues (CDN, images externes, `data:`/`blob:`) sont
 * laissées intactes.
 */
export function resolveMediaUrl(url?: string | null): string | undefined {
  if (!url) return undefined;
  const value = String(url).trim();
  if (!value) return undefined;

  // Déjà relatif (`/media/x.jpg`) : rien à faire.
  if (value.startsWith('/') && !value.startsWith('//')) return value;

  try {
    const fallbackOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'http://localhost';
    const parsed = new URL(value, fallbackOrigin);
    if (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      parsed.pathname.startsWith('/media/')
    ) {
      return `${parsed.pathname}${parsed.search}`;
    }
  } catch {
    // URL non analysable (rare) : on renvoie la valeur d'origine.
  }

  return value;
}
