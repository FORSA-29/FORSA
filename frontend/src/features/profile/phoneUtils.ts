/**
 * Utilitaires pour le formatage et la validation des numéros de téléphone algériens.
 */

export const extractAlgerianMobile9 = (raw: string | null | undefined): string => {
  if (!raw) return '';
  let d = raw.replace(/\D/g, '');
  if (d.startsWith('213') && d.length >= 11) d = d.slice(3);
  if (d.startsWith('0') && d.length === 10) d = d.slice(1);
  return d.slice(0, 9);
};

export const formatAlgerianMobileDisplay = (raw: string | null | undefined): string => {
  const d = extractAlgerianMobile9(raw);
  if (!d) return '';
  if (d.length <= 1) return d;
  if (d.length <= 3) return `${d.slice(0, 1)} ${d.slice(1)}`;
  if (d.length <= 5) return `${d.slice(0, 1)} ${d.slice(1, 3)} ${d.slice(3)}`;
  if (d.length <= 7) return `${d.slice(0, 1)} ${d.slice(1, 3)} ${d.slice(3, 5)} ${d.slice(5)}`;
  return `${d.slice(0, 1)} ${d.slice(1, 3)} ${d.slice(3, 5)} ${d.slice(5, 7)} ${d.slice(7, 9)}`;
};
