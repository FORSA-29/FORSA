import { useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

/**
 * Gestion du défilement lors des changements de route.
 *
 * React Router ne remonte pas la page en haut : sans ce composant, une
 * navigation depuis une page défilée (profil, localisation, accueil…)
 * arrive au milieu de la page suivante (Paramètres, etc.).
 *
 * - Navigation avant (clic sur un lien) : nouvelle page toujours en haut.
 * - Bouton Retour / Avant du navigateur : la position précédente de la
 *   page retrouvée est restaurée, comme attendu.
 * - Lien avec ancre (#…) : défilement natif vers l'ancre, on ne force rien.
 */
export const ScrollManager: React.FC = () => {
  const location = useLocation();
  const navigationType = useNavigationType();
  const positionsRef = useRef(new Map<string, number>());

  // Laisser le navigateur gérer la restauration lui-même nous empêcherait
  // d'appliquer les règles ci-dessus : on prend la main.
  useEffect(() => {
    if ('scrollRestoration' in history) {
      history.scrollRestoration = 'manual';
    }
  }, []);

  // Mémorise la position de défilement de la page qu'on quitte,
  // sous sa clé d'historique, pour pouvoir la restaurer au Retour.
  useEffect(() => {
    const key = location.key;
    return () => {
      positionsRef.current.set(key, window.scrollY);
    };
  }, [location.key]);

  useEffect(() => {
    if (location.hash) return;
    if (navigationType === 'POP') {
      window.scrollTo(0, positionsRef.current.get(location.key) ?? 0);
    } else {
      window.scrollTo(0, 0);
    }
  }, [location.key, location.pathname, location.hash, navigationType]);

  return null;
};

export default ScrollManager;
