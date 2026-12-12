// Barrel minimal pour la branche MS3 : le module réservations n'a besoin que
// de RequireRole (routes marchand protégées) et de authService (authFetch,
// profil courant). Les pages MS1 (Login, Register, VerifyEmail, ...) vivent
// sur feature/ms1-accounts et dans devops ; elles ne sont pas copiées ici
// afin de garder cette branche limitée aux réservations et à ses dépendances
// directes — même contenu que devops pour les fichiers copiés.
export * from './components/RequireRole';
export * from './services/authService';
